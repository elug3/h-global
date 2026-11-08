package video

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/elug3/h-global/hg-server/internal/platform/db"
	"github.com/elug3/h-global/hg-server/internal/platform/storage"
	"github.com/elug3/h-global/hg-server/internal/relay"
)

// A worker that stops reporting for this long has died; another one takes
// the video over.
const (
	heartbeatEvery = 20 * time.Second
	staleAfter     = 2 * time.Minute
)

// errGone means the video was deleted or started again while being made.
var errGone = errors.New("video deleted or restarted")

// job is a claimed video.
type job struct {
	showID    uuid.UUID
	source    string
	uploadKey *string
	attempt   int
}

// Run makes queued videos one at a time until ctx ends. Several processes
// may run it: a video is claimed with SKIP LOCKED and kept with a heartbeat.
func (s *Service) Run(ctx context.Context) {
	for ctx.Err() == nil {
		did, err := s.RunOnce(ctx)
		if err != nil && ctx.Err() == nil {
			slog.Error("video: run", "err", err)
		}
		if did {
			continue
		}
		select {
		case <-ctx.Done():
		case <-s.wake():
		case <-time.After(10 * time.Second):
		}
	}
}

// RunOnce claims one queued (or abandoned) video and makes its frames. It
// reports whether there was one.
func (s *Service) RunOnce(ctx context.Context) (bool, error) {
	var j job
	err := s.DB.Pool.QueryRow(ctx,
		`UPDATE show_videos SET status = 'processing', stage = 'downloading', progress_pct = 0, error = '', updated_at = now()
		 WHERE show_id = (
		   SELECT show_id FROM show_videos
		   WHERE status = 'queued' OR (status = 'processing' AND updated_at < now() - make_interval(secs => $1))
		   ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED)
		 RETURNING show_id, source, upload_key, attempt`, staleAfter.Seconds()).
		Scan(&j.showID, &j.source, &j.uploadKey, &j.attempt)
	if err != nil {
		if db.IsNoRows(err) || ctx.Err() != nil {
			return false, nil
		}
		return false, err
	}
	s.process(ctx, j)
	return true, nil
}

// update changes the claimed row, or returns errGone if it is no longer this
// attempt's.
func (s *Service) update(ctx context.Context, j job, sql string, args ...any) error {
	tag, err := s.DB.Pool.Exec(ctx, `UPDATE show_videos SET `+sql+`, updated_at = now() WHERE show_id = $1 AND attempt = $2`,
		append([]any{j.showID, j.attempt}, args...)...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errGone
	}
	return nil
}

// progress reports a stage at most every 2 seconds.
type progress struct {
	s     *Service
	ctx   context.Context
	j     job
	last  time.Time
	stage string
}

func (p *progress) report(stage string, pct int) error {
	if stage == p.stage && time.Since(p.last) < 2*time.Second {
		return nil
	}
	p.stage, p.last = stage, time.Now()
	return p.s.update(p.ctx, p.j, `stage = $3, progress_pct = $4`, stage, min(max(pct, 0), 99))
}

func (s *Service) process(parent context.Context, j job) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	// The heartbeat keeps the claim, and stops the work if the video is
	// deleted or started again.
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		t := time.NewTicker(heartbeatEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := s.update(ctx, j, `progress_pct = progress_pct`); errors.Is(err, errGone) {
					cancel()
					return
				}
			}
		}
	}()
	frames, duration, err := s.make(ctx, j)
	stopped := ctx.Err() != nil // by the heartbeat or by shutdown
	cancel()
	wg.Wait()

	done := context.WithoutCancel(parent)
	gone := errors.Is(err, errGone) || (err != nil && stopped && parent.Err() == nil)
	if err == nil {
		err = s.update(done, j, `status = 'ready', stage = '', progress_pct = 100, frame_count = $3, duration_sec = $4, upload_key = NULL`,
			frames, duration)
		if err == nil {
			if j.uploadKey != nil {
				_ = s.Storage.Delete(done, *j.uploadKey)
			}
			slog.Info("video: ready", "show", j.showID, "frames", frames)
			return
		}
		gone = errors.Is(err, errGone)
	}
	s.removeFrames(j, frames)
	if gone || parent.Err() != nil {
		// Deleted or restarted: the new owner of the row cleans up the rest.
		// Shutting down: the video is taken over after staleAfter.
		return
	}
	slog.Warn("video: failed", "show", j.showID, "err", err)
	if j.uploadKey != nil {
		_ = s.Storage.Delete(done, *j.uploadKey)
	}
	_ = s.update(done, j, `status = 'failed', stage = '', progress_pct = 0, frame_count = 0, upload_key = NULL, error = $3`,
		truncate(err.Error(), 500))
}

func (s *Service) removeFrames(j job, n int) {
	for sec := range n {
		_ = s.Storage.Delete(context.Background(), storage.FrameKey(j.showID.String(), j.attempt, sec))
	}
}

// make fetches the recording into a work directory and stores its frames.
// It returns how many frames it stored (also on error, for cleanup).
func (s *Service) make(ctx context.Context, j job) (int, *int, error) {
	dir := filepath.Join(s.Config.WorkDir, fmt.Sprintf("%s-%d", j.showID, j.attempt))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return 0, nil, err
	}
	defer os.RemoveAll(dir)
	p := &progress{s: s, ctx: ctx, j: j}
	if err := p.report("downloading", 0); err != nil {
		return 0, nil, err
	}

	var file string
	var err error
	if j.source == SourceYouTube {
		file, err = s.download(ctx, dir, j, p)
	} else {
		file, err = s.copyUpload(ctx, dir, j)
	}
	if err != nil {
		return 0, nil, err
	}
	var duration *int
	if d, err := s.probe(ctx, file); err == nil {
		sec := int(d)
		duration = &sec
	}
	n, err := s.extract(ctx, file, j, duration, p)
	return n, duration, err
}

func (s *Service) copyUpload(ctx context.Context, dir string, j job) (string, error) {
	if j.uploadKey == nil {
		return "", errors.New("the uploaded recording is missing")
	}
	src, err := s.Storage.Open(ctx, *j.uploadKey)
	if err != nil {
		return "", fmt.Errorf("the uploaded recording is missing: %w", err)
	}
	defer src.Close()
	file := filepath.Join(dir, "video"+filepath.Ext(*j.uploadKey))
	dst, err := os.Create(file)
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(dst, src); err != nil {
		dst.Close()
		return "", err
	}
	return file, dst.Close()
}

// YTDLPArgs builds the download command: the video only (frames need no
// sound), up to 1080p, H.264 when there is one.
func (s *Service) YTDLPArgs(dir, videoID string) []string {
	a := []string{"--no-playlist", "--no-part", "--newline", "--no-colors",
		"-f", "bv*[height<=1080][vcodec^=avc1]/bv*[height<=1080]/b[height<=1080]/b",
		"--progress-template", "download:hgprogress %(progress._percent_str)s",
		"-o", filepath.Join(dir, "video.%(ext)s")}
	if s.Config.YTDLPCookies != "" {
		a = append(a, "--cookies", s.Config.YTDLPCookies)
	}
	return append(a, "https://www.youtube.com/watch?v="+videoID)
}

func (s *Service) download(ctx context.Context, dir string, j job, p *progress) (string, error) {
	sh, err := s.Live.Show(ctx, j.showID)
	if err != nil {
		return "", err
	}
	if sh.YouTubeVideoID == "" {
		return "", errors.New("the show has no YouTube link")
	}
	cmd := exec.CommandContext(ctx, s.Config.YTDLP, s.YTDLPArgs(dir, sh.YouTubeVideoID)...)
	cmd.WaitDelay = 5 * time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return "", err
	}
	var stderr strings.Builder
	cmd.Stderr = &tail{b: &stderr}
	if err := cmd.Start(); err != nil {
		return "", fmt.Errorf("start yt-dlp: %w", err)
	}
	var reportErr error
	sc := bufio.NewScanner(out)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if v, ok := strings.CutPrefix(line, "hgprogress "); ok && reportErr == nil {
			if pct, err := strconv.ParseFloat(strings.TrimSpace(strings.TrimSuffix(v, "%")), 64); err == nil {
				reportErr = p.report("downloading", int(pct))
			}
		}
	}
	if err := cmd.Wait(); err != nil {
		if reportErr != nil {
			return "", reportErr
		}
		return "", fmt.Errorf("yt-dlp: %s", lastLine(stderr.String(), err))
	}
	if reportErr != nil {
		return "", reportErr
	}
	matches, _ := filepath.Glob(filepath.Join(dir, "video.*"))
	if len(matches) == 0 {
		return "", errors.New("yt-dlp finished without a file")
	}
	return matches[0], nil
}

func (s *Service) probe(ctx context.Context, file string) (float64, error) {
	out, err := exec.CommandContext(ctx, s.Config.FFprobe, "-v", "error",
		"-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file).Output()
	if err != nil {
		return 0, err
	}
	return strconv.ParseFloat(strings.TrimSpace(string(out)), 64)
}

// FFmpegArgs builds the extraction command: one frame a second, as JPEG on
// stdout, no wider than the configured width. Frame n is second n.
func (s *Service) FFmpegArgs(file string) []string {
	w := s.Config.FrameWidth
	if w <= 0 {
		w = 1280
	}
	return []string{"-hide_banner", "-loglevel", "error", "-nostats", "-i", file, "-an", "-sn",
		"-vf", fmt.Sprintf("fps=1,scale='min(%d,iw)':-2", w),
		"-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "pipe:1"}
}

func (s *Service) extract(ctx context.Context, file string, j job, duration *int, p *progress) (int, error) {
	cmd := exec.CommandContext(ctx, s.Config.FFmpeg, s.FFmpegArgs(file)...)
	cmd.WaitDelay = 5 * time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return 0, err
	}
	var stderr strings.Builder
	cmd.Stderr = &tail{b: &stderr}
	if err := cmd.Start(); err != nil {
		return 0, fmt.Errorf("start ffmpeg: %w", err)
	}
	frames := relay.NewJPEGReader(out)
	n := 0
	var loopErr error
	for {
		img, err := frames.Next()
		if err != nil {
			if err != io.EOF && err != io.ErrUnexpectedEOF {
				loopErr = err
			}
			break
		}
		if err := s.Storage.Put(ctx, storage.FrameKey(j.showID.String(), j.attempt, n), bytes.NewReader(img)); err != nil {
			loopErr = err
			break
		}
		n++
		pct := 0
		if duration != nil && *duration > 0 {
			pct = n * 100 / *duration
		}
		if err := p.report("extracting", pct); err != nil {
			loopErr = err
			break
		}
	}
	if loopErr != nil {
		_ = cmd.Cancel()
		_ = cmd.Wait()
		return n, loopErr
	}
	if err := cmd.Wait(); err != nil {
		return n, fmt.Errorf("ffmpeg: %s", lastLine(stderr.String(), err))
	}
	if n == 0 {
		return 0, errors.New("the recording has no video frames")
	}
	return n, nil
}

// tail keeps the last 4 KB written.
type tail struct{ b *strings.Builder }

func (t *tail) Write(p []byte) (int, error) {
	t.b.Write(p)
	if t.b.Len() > 8192 {
		s := t.b.String()
		t.b.Reset()
		t.b.WriteString(s[len(s)-4096:])
	}
	return len(p), nil
}

func lastLine(s string, err error) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	if l := strings.TrimSpace(lines[len(lines)-1]); l != "" {
		return l
	}
	return err.Error()
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

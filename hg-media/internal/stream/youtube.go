package stream

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ErrEnded means the input will not come back (the YouTube live is over), so
// the stream stops instead of retrying.
var ErrEnded = errors.New("the broadcast has ended")

// Source is one stream input. Session connects once, calls emit for every
// frame and returns when the input stops; the stream then retries.
type Source interface {
	Session(ctx context.Context, emit func(jpeg []byte, offset *int)) error
}

// YouTube pulls a live video from YouTube: yt-dlp finds the HLS playlist,
// ffmpeg reads it from the live edge and decodes JPEG frames.
type YouTube struct {
	VideoID string
	FFmpeg  string
	YTDLP   string
	Cookies string // cookies.txt for YouTube sign-in (optional)
	FPS     int
	HTTP    *http.Client
	Now     func() time.Time

	mu    sync.Mutex
	delay *time.Duration // behind the camera, measured at the last connect
}

// liveInfo is the part of `yt-dlp -J` used here. With one format selected,
// its url is at the top level.
type liveInfo struct {
	LiveStatus       string `json:"live_status"`
	URL              string `json:"url"`
	ReleaseTimestamp *int64 `json:"release_timestamp"`
}

// YTDLPArgs asks for the video's metadata and the playlist of its best video
// track, up to 1920 px on the long side (a phone broadcast is portrait).
func (y *YouTube) YTDLPArgs() []string {
	a := []string{"-J", "--no-warnings", "--no-playlist",
		"-f", "bv*[height<=1920][width<=1920]/bv*/b"}
	if y.Cookies != "" {
		a = append(a, "--cookies", y.Cookies)
	}
	return append(a, "https://www.youtube.com/watch?v="+y.VideoID)
}

// FFmpegArgs reads the playlist from its newest segment and writes JPEG
// frames to stdout.
func (y *YouTube) FFmpegArgs(playlist string) []string {
	fps := y.FPS
	if fps <= 0 {
		fps = 2
	}
	return []string{"-hide_banner", "-loglevel", "warning", "-nostats",
		"-live_start_index", "-1", "-i", playlist,
		"-map", "0:v:0", "-vf", fmt.Sprintf("fps=%d", fps),
		"-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1"}
}

// DelaySec is how far the frames are behind the camera, when known.
func (y *YouTube) DelaySec() *int {
	y.mu.Lock()
	defer y.mu.Unlock()
	if y.delay == nil {
		return nil
	}
	s := int(y.delay.Round(time.Second) / time.Second)
	return &s
}

func (y *YouTube) now() time.Time {
	if y.Now != nil {
		return y.Now()
	}
	return time.Now()
}

func (y *YouTube) Session(ctx context.Context, emit func([]byte, *int)) error {
	info, err := y.resolve(ctx)
	if err != nil {
		return err
	}
	switch info.LiveStatus {
	case "is_live":
	case "is_upcoming":
		return errors.New("the YouTube live has not started yet")
	default:
		return ErrEnded
	}
	if info.URL == "" {
		return errors.New("yt-dlp gave no stream address")
	}

	// Frames are this far behind the camera; with the broadcast's start, that
	// places each frame in the replay.
	var start *time.Time
	if info.ReleaseTimestamp != nil {
		t := time.Unix(*info.ReleaseTimestamp, 0)
		start = &t
	}
	delay, derr := y.measureDelay(ctx, info.URL)
	y.mu.Lock()
	if derr == nil {
		y.delay = &delay
	} else {
		y.delay = nil
	}
	y.mu.Unlock()

	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	dog := newWatchdog(sctx, cancel, youtubeStall)
	cmd := exec.CommandContext(sctx, y.FFmpeg, y.FFmpegArgs(info.URL)...)
	cmd.WaitDelay = 2 * time.Second
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr lastLines
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start ffmpeg: %w", err)
	}
	frames := NewJPEGReader(stdout)
	for {
		img, err := frames.Next()
		if err != nil {
			break
		}
		var offset *int
		if start != nil && derr == nil {
			sec := max(int(y.now().Add(-delay).Sub(*start)/time.Second), 0)
			offset = &sec
		}
		dog.fed()
		emit(img, offset)
	}
	err = cmd.Wait()
	if ctx.Err() != nil {
		return nil
	}
	if dog.bit() {
		return fmt.Errorf("no frames for %s", youtubeStall)
	}
	if err != nil {
		return fmt.Errorf("ffmpeg: %s", stderr.last(err))
	}
	return errors.New("ffmpeg: the stream stopped")
}

func (y *YouTube) resolve(ctx context.Context) (liveInfo, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, y.YTDLP, y.YTDLPArgs()...)
	var stderr lastLines
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return liveInfo{}, fmt.Errorf("yt-dlp: %s", stderr.last(err))
	}
	var info liveInfo
	if err := json.Unmarshal(out, &info); err != nil {
		return liveInfo{}, fmt.Errorf("yt-dlp output: %w", err)
	}
	return info, nil
}

// measureDelay reads the playlist once: its program dates give the camera
// time of the newest segment. ffmpeg starts at that segment's beginning.
func (y *YouTube) measureDelay(ctx context.Context, playlist string) (time.Duration, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, playlist, nil)
	if err != nil {
		return 0, err
	}
	client := y.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("playlist: HTTP %d", res.StatusCode)
	}
	at := y.now()
	newest, err := NewestSegment(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return 0, err
	}
	return at.Sub(newest), nil
}

// NewestSegment returns the camera time at which the playlist's last segment
// begins, from EXT-X-PROGRAM-DATE-TIME and the segment durations.
func NewestSegment(r io.Reader) (time.Time, error) {
	var (
		cur, last time.Time
		dated     bool
		dur       time.Duration
		found     bool
	)
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		switch {
		case strings.HasPrefix(line, "#EXT-X-PROGRAM-DATE-TIME:"):
			t, err := time.Parse(time.RFC3339Nano, strings.TrimPrefix(line, "#EXT-X-PROGRAM-DATE-TIME:"))
			if err != nil {
				return time.Time{}, fmt.Errorf("program date: %w", err)
			}
			cur, dated = t, true
		case strings.HasPrefix(line, "#EXTINF:"):
			v, _, _ := strings.Cut(strings.TrimPrefix(line, "#EXTINF:"), ",")
			sec, err := strconv.ParseFloat(v, 64)
			if err != nil {
				return time.Time{}, fmt.Errorf("segment duration: %w", err)
			}
			dur = time.Duration(sec * float64(time.Second))
		case line != "" && !strings.HasPrefix(line, "#"):
			if dated {
				last, found = cur, true
				cur = cur.Add(dur)
			}
		}
	}
	if err := sc.Err(); err != nil {
		return time.Time{}, err
	}
	if !found {
		return time.Time{}, errors.New("the playlist has no program dates")
	}
	return last, nil
}

// youtubeStall is how long the YouTube pull may go without a frame before it
// reconnects. ffmpeg can wait forever on a playlist that stopped growing.
const youtubeStall = 30 * time.Second

// watchdog cancels a session that has gone quiet for too long.
type watchdog struct {
	mu     sync.Mutex
	last   time.Time
	bitten bool
}

func newWatchdog(ctx context.Context, cancel context.CancelFunc, after time.Duration) *watchdog {
	d := &watchdog{last: time.Now()}
	go func() {
		t := time.NewTicker(min(after/4, 5*time.Second))
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				d.mu.Lock()
				quiet := time.Since(d.last) > after
				d.bitten = d.bitten || quiet
				d.mu.Unlock()
				if quiet {
					cancel()
					return
				}
			}
		}
	}()
	return d
}

func (d *watchdog) fed() {
	d.mu.Lock()
	d.last = time.Now()
	d.mu.Unlock()
}

func (d *watchdog) bit() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.bitten
}

// lastLines keeps the end of a process's stderr for error messages.
type lastLines struct {
	mu  sync.Mutex
	buf []byte
}

func (l *lastLines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.buf = append(l.buf, p...)
	if len(l.buf) > 4096 {
		l.buf = l.buf[len(l.buf)-4096:]
	}
	return len(p), nil
}

// last returns the last non-empty line, or err's text.
func (l *lastLines) last(err error) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	lines := strings.Split(strings.TrimSpace(string(l.buf)), "\n")
	if s := strings.TrimSpace(lines[len(lines)-1]); s != "" {
		return s
	}
	return err.Error()
}

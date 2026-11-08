// Package video is the video source (plan 5.8): a show's recording,
// downloaded from YouTube with yt-dlp or uploaded, becomes one frame a
// second, so staff can list products from it after the stream. Frames are
// kept in storage; a capture copies one, with its second in the recording as
// the replay time.
package video

import (
	"bytes"
	"context"
	"io"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/elug3/h-global/hg-server/internal/live"
	"github.com/elug3/h-global/hg-server/internal/platform/apperr"
	"github.com/elug3/h-global/hg-server/internal/platform/config"
	"github.com/elug3/h-global/hg-server/internal/platform/db"
	"github.com/elug3/h-global/hg-server/internal/platform/storage"
	"github.com/elug3/h-global/hg-server/internal/platform/upload"
)

// Statuses and sources.
const (
	StatusQueued     = "queued"
	StatusProcessing = "processing"
	StatusReady      = "ready"
	StatusFailed     = "failed"

	SourceYouTube = "youtube"
	SourceUpload  = "upload"
)

// Video is a show's recording and the state of its frames.
type Video struct {
	ShowID      uuid.UUID `json:"show_id"`
	Source      string    `json:"source"`
	Status      string    `json:"status"`
	Stage       string    `json:"stage"` // while processing: downloading or extracting
	ProgressPct int       `json:"progress_pct"`
	DurationSec *int      `json:"duration_sec"`
	FrameCount  int       `json:"frame_count"` // frame n is second n of the recording
	Version     int       `json:"version"`     // changes with every start; part of frame URLs
	Error       string    `json:"error"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`

	uploadKey *string
}

// Service manages show videos. The Worker does the slow part.
type Service struct {
	DB      *db.DB
	Live    *live.Service
	Storage storage.Storage
	Config  config.Video

	wakeOnce sync.Once
	wakeCh   chan struct{}
}

// wake tells a worker in this process that a video is queued.
func (s *Service) wake() chan struct{} {
	s.wakeOnce.Do(func() { s.wakeCh = make(chan struct{}, 1) })
	return s.wakeCh
}

func (s *Service) nudge() {
	select {
	case s.wake() <- struct{}{}:
	default:
	}
}

const videoCols = `show_id, source, status, stage, progress_pct, duration_sec, frame_count, attempt, error,
	created_at, updated_at, upload_key`

func scanVideo(row pgx.Row) (Video, error) {
	var v Video
	err := row.Scan(&v.ShowID, &v.Source, &v.Status, &v.Stage, &v.ProgressPct, &v.DurationSec, &v.FrameCount,
		&v.Version, &v.Error, &v.CreatedAt, &v.UpdatedAt, &v.uploadKey)
	if db.IsNoRows(err) {
		return v, apperr.NotFound("video")
	}
	return v, err
}

// Get returns a show's video, or nil if it has none.
func (s *Service) Get(ctx context.Context, showID uuid.UUID) (*Video, error) {
	if _, err := s.Live.Show(ctx, showID); err != nil {
		return nil, err
	}
	v, err := scanVideo(s.DB.Q(ctx).QueryRow(ctx, `SELECT `+videoCols+` FROM show_videos WHERE show_id = $1`, showID))
	if apperr.Is(err, "video_not_found") {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &v, nil
}

// StartYouTube queues the show's YouTube recording for download.
func (s *Service) StartYouTube(ctx context.Context, showID, staffID uuid.UUID) (Video, error) {
	return s.start(ctx, showID, staffID, SourceYouTube, nil)
}

// StartUpload stores an uploaded recording (MP4, QuickTime or WebM) and
// queues it. r is read to the end, up to Config.MaxUploadBytes.
func (s *Service) StartUpload(ctx context.Context, showID, staffID uuid.UUID, r io.Reader) (Video, error) {
	sh, err := s.Live.Show(ctx, showID)
	if err != nil {
		return Video{}, err
	}
	if sh.Status != live.ShowEnded {
		return Video{}, errNotEnded
	}
	head := make([]byte, 16)
	n, _ := io.ReadFull(r, head)
	_, ext, ok := upload.VideoType(head[:n])
	if !ok {
		return Video{}, apperr.Invalid("invalid_video", "the recording must be MP4, QuickTime or WebM")
	}
	key := upload.Key(storage.VideoPrefix+"uploads/", ext)
	body := &limited{r: io.MultiReader(bytes.NewReader(head[:n]), r), n: s.Config.MaxUploadBytes}
	if err := s.Storage.Put(ctx, key, body); err != nil {
		_ = s.Storage.Delete(context.WithoutCancel(ctx), key)
		if body.over {
			return Video{}, apperr.Invalid("file_too_large", "the recording is larger than %d MB", s.Config.MaxUploadBytes>>20)
		}
		return Video{}, apperr.Invalid("invalid_upload", "could not read the recording")
	}
	v, err := s.start(ctx, showID, staffID, SourceUpload, &key)
	if err != nil {
		_ = s.Storage.Delete(context.WithoutCancel(ctx), key)
	}
	return v, err
}

// limited fails a read past n bytes, so Put does not keep a cut-off file.
type limited struct {
	r    io.Reader
	n    int64
	over bool
}

func (l *limited) Read(p []byte) (int, error) {
	k, err := l.r.Read(p)
	l.n -= int64(k)
	if l.n < 0 {
		l.over = true
		return k, apperr.Invalid("file_too_large", "too large")
	}
	return k, err
}

var errNotEnded = apperr.Conflict("show_not_ended", "a show's recording is used after the show ends")

// start replaces the show's video with a queued one. A video being made
// must finish or be deleted first.
func (s *Service) start(ctx context.Context, showID, staffID uuid.UUID, source string, uploadKey *string) (Video, error) {
	var out Video
	var old *Video
	err := s.DB.InTx(ctx, func(ctx context.Context) error {
		var status, videoID string
		err := s.DB.Q(ctx).QueryRow(ctx, `SELECT status, youtube_video_id FROM shows WHERE id = $1 FOR UPDATE`, showID).
			Scan(&status, &videoID)
		if db.IsNoRows(err) {
			return apperr.NotFound("show")
		}
		if err != nil {
			return err
		}
		if status != live.ShowEnded {
			return errNotEnded
		}
		if source == SourceYouTube && videoID == "" {
			return apperr.Conflict("youtube_url_required", "add the show's YouTube link first")
		}
		prev, err := scanVideo(s.DB.Q(ctx).QueryRow(ctx, `SELECT `+videoCols+` FROM show_videos WHERE show_id = $1`, showID))
		switch {
		case err == nil:
			if prev.Status == StatusQueued || prev.Status == StatusProcessing {
				return apperr.Conflict("video_processing", "the recording is being processed")
			}
			old = &prev
		case !apperr.Is(err, "video_not_found"):
			return err
		}
		out, err = scanVideo(s.DB.Q(ctx).QueryRow(ctx,
			`INSERT INTO show_videos (show_id, source, status, upload_key, attempt, created_by)
			 VALUES ($1, $2, 'queued', $3, 1, $4)
			 ON CONFLICT (show_id) DO UPDATE SET source = $2, status = 'queued', stage = '', progress_pct = 0,
			   upload_key = $3, duration_sec = NULL, frame_count = 0, error = '', attempt = show_videos.attempt + 1,
			   created_by = $4, created_at = now(), updated_at = now()
			 RETURNING `+videoCols, showID, source, uploadKey, staffID))
		return err
	})
	if err != nil {
		return Video{}, err
	}
	if old != nil {
		go s.removeFiles(*old)
	}
	s.nudge()
	return out, nil
}

// removeFiles deletes a video's frames and uploaded recording.
func (s *Service) removeFiles(v Video) {
	ctx := context.Background()
	for sec := range v.FrameCount {
		_ = s.Storage.Delete(ctx, storage.FrameKey(v.ShowID.String(), v.Version, sec))
	}
	if v.uploadKey != nil {
		_ = s.Storage.Delete(ctx, *v.uploadKey)
	}
}

// Delete removes a show's video and its frames. A worker still making it
// notices and removes what it wrote.
func (s *Service) Delete(ctx context.Context, showID uuid.UUID) error {
	v, err := scanVideo(s.DB.Q(ctx).QueryRow(ctx,
		`DELETE FROM show_videos WHERE show_id = $1 RETURNING `+videoCols, showID))
	if err != nil {
		return err
	}
	go s.removeFiles(v)
	return nil
}

func (s *Service) ready(ctx context.Context, showID uuid.UUID, sec int) (Video, error) {
	v, err := s.Get(ctx, showID)
	if err != nil {
		return Video{}, err
	}
	if v == nil || v.Status != StatusReady {
		return Video{}, apperr.Conflict("video_not_ready", "the recording's frames are not ready")
	}
	if sec < 0 || sec >= v.FrameCount {
		return Video{}, apperr.NotFound("frame")
	}
	return *v, nil
}

// Frame opens the frame at second sec of the show's recording.
func (s *Service) Frame(ctx context.Context, showID uuid.UUID, sec int) (io.ReadCloser, error) {
	v, err := s.ready(ctx, showID, sec)
	if err != nil {
		return nil, err
	}
	f, err := s.Storage.Open(ctx, storage.FrameKey(showID.String(), v.Version, sec))
	if err != nil {
		return nil, apperr.NotFound("frame")
	}
	return f, nil
}

// Capture keeps the frame at second sec as a capture for quick listing.
func (s *Service) Capture(ctx context.Context, showID, staffID uuid.UUID, sec int) (live.Capture, error) {
	f, err := s.Frame(ctx, showID, sec)
	if err != nil {
		return live.Capture{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, upload.MaxImageBytes))
	if err != nil {
		return live.Capture{}, err
	}
	return s.Live.SaveVideoCapture(ctx, showID, staffID, data, sec)
}

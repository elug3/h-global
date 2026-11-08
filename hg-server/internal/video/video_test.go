package video_test

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/elug3/h-global/hg-server/internal/catalog"
	"github.com/elug3/h-global/hg-server/internal/live"
	"github.com/elug3/h-global/hg-server/internal/platform/apperr"
	"github.com/elug3/h-global/hg-server/internal/platform/config"
	"github.com/elug3/h-global/hg-server/internal/platform/dbtest"
	"github.com/elug3/h-global/hg-server/internal/platform/events"
	"github.com/elug3/h-global/hg-server/internal/platform/storage"
	"github.com/elug3/h-global/hg-server/internal/video"
)

type fixture struct {
	live  *live.Service
	video *video.Service
	dir   string
	staff uuid.UUID
}

func setup(t *testing.T) *fixture {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	d := dbtest.New(t)
	f := &fixture{dir: t.TempDir()}
	st := storage.Local{Dir: f.dir}
	cat := &catalog.Service{DB: d, Store: catalog.Postgres{DB: d}, MediaBaseURL: "/media"}
	f.live = &live.Service{DB: d, Store: live.Postgres{DB: d}, Catalog: cat, Bus: events.NewBus(d), Storage: st}
	f.video = &video.Service{DB: d, Live: f.live, Storage: st, Config: config.Video{
		YTDLP: "yt-dlp", FFmpeg: "ffmpeg", FFprobe: "ffprobe", WorkDir: t.TempDir(), MaxUploadBytes: 50 << 20, FrameWidth: 160}}
	if err := d.Pool.QueryRow(context.Background(),
		`INSERT INTO staff (email, name, role, password_hash) VALUES ('cs@x', 'CS', 'cs', 'h') RETURNING id`).Scan(&f.staff); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *fixture) endedShow(t *testing.T, youtube string) live.Show {
	ctx := context.Background()
	sh, err := f.live.CreateShow(ctx, f.staff, live.NewShow{Title: "Recorded", YouTubeURL: youtube})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.live.Start(ctx, sh.ID); err != nil {
		t.Fatal(err)
	}
	if sh, err = f.live.End(ctx, sh.ID); err != nil {
		t.Fatal(err)
	}
	return sh
}

// recording makes a 4-second MP4.
func recording(t *testing.T) []byte {
	out := filepath.Join(t.TempDir(), "rec.mp4")
	cmd := exec.Command("ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=4",
		"-c:v", "mpeg4", "-pix_fmt", "yuv420p", out)
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v %s", err, b)
	}
	b, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func (f *fixture) files(t *testing.T, sub string) int {
	n := 0
	_ = filepath.Walk(filepath.Join(f.dir, sub), func(_ string, info os.FileInfo, _ error) error {
		if info != nil && !info.IsDir() {
			n++
		}
		return nil
	})
	return n
}

func (f *fixture) eventually(t *testing.T, what string, ok func() bool) {
	for i := 0; i < 100 && !ok(); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if !ok() {
		t.Fatal(what)
	}
}

func TestUploadedRecordingToListing(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	sh := f.endedShow(t, "")

	v, err := f.video.StartUpload(ctx, sh.ID, f.staff, bytes.NewReader(recording(t)))
	if err != nil || v.Status != video.StatusQueued || v.Source != video.SourceUpload {
		t.Fatalf("start: %+v %v", v, err)
	}
	if _, err := f.video.StartUpload(ctx, sh.ID, f.staff, bytes.NewReader(recording(t))); !apperr.Is(err, "video_processing") {
		t.Fatalf("second start: %v", err)
	}
	if did, err := f.video.RunOnce(ctx); !did || err != nil {
		t.Fatalf("run: %v %v", did, err)
	}
	got, err := f.video.Get(ctx, sh.ID)
	if err != nil || got.Status != video.StatusReady || got.FrameCount < 4 || got.FrameCount > 5 ||
		got.DurationSec == nil || *got.DurationSec != 4 {
		t.Fatalf("after run: %+v %v", got, err)
	}
	if n := f.files(t, "videos/uploads"); n != 0 {
		t.Fatalf("uploaded recording kept: %d files", n)
	}
	if n := f.files(t, "videos/"+sh.ID.String()); n != got.FrameCount {
		t.Fatalf("frames stored: %d, want %d", n, got.FrameCount)
	}
	if did, _ := f.video.RunOnce(ctx); did {
		t.Fatal("nothing should be left to run")
	}

	// A frame becomes a capture at its second, then a numbered item.
	c, err := f.video.Capture(ctx, sh.ID, f.staff, 2)
	if err != nil || c.Source != "video" || c.BroadcastOffsetSec == nil || *c.BroadcastOffsetSec != 2 || c.Width != 160 {
		t.Fatalf("capture: %+v %v", c, err)
	}
	if _, err := f.video.Capture(ctx, sh.ID, f.staff, got.FrameCount); !apperr.Is(err, "frame_not_found") {
		t.Fatalf("frame past the end: %v", err)
	}
	price := int64(15_000)
	it, err := f.live.QuickList(ctx, sh.ID, f.staff, live.QuickListInput{CaptureID: &c.ID, PriceWon: &price,
		Stock: catalog.NewStock{Qty: 1}})
	if err != nil || it.Number != 1 || it.BroadcastOffsetSec == nil || *it.BroadcastOffsetSec != 2 {
		t.Fatalf("listing: %+v %v", it, err)
	}

	// Starting again replaces the frames; deleting the show removes them.
	if _, err := f.video.StartUpload(ctx, sh.ID, f.staff, bytes.NewReader(recording(t))); err != nil {
		t.Fatal(err)
	}
	if _, err := f.video.RunOnce(ctx); err != nil {
		t.Fatal(err)
	}
	again, _ := f.video.Get(ctx, sh.ID)
	if again.Version != got.Version+1 || again.Status != video.StatusReady {
		t.Fatalf("second video: %+v", again)
	}
	f.eventually(t, "old frames removed", func() bool { return f.files(t, "videos/"+sh.ID.String()) == again.FrameCount })
	if _, err := f.live.DeleteShow(ctx, sh.ID, false); err != nil {
		t.Fatal(err)
	}
	f.eventually(t, "frames removed with the show", func() bool { return f.files(t, "videos") == 0 })
}

func TestVideoRules(t *testing.T) {
	f := setup(t)
	ctx := context.Background()

	// Only after the show, and YouTube needs the link.
	draft, _ := f.live.CreateShow(ctx, f.staff, live.NewShow{Title: "Draft", YouTubeURL: "https://youtu.be/dQw4w9WgXcQ"})
	if _, err := f.video.StartYouTube(ctx, draft.ID, f.staff); !apperr.Is(err, "show_not_ended") {
		t.Fatalf("draft show: %v", err)
	}
	noLink := f.endedShow(t, "")
	if _, err := f.video.StartYouTube(ctx, noLink.ID, f.staff); !apperr.Is(err, "youtube_url_required") {
		t.Fatalf("no link: %v", err)
	}
	if _, err := f.video.StartUpload(ctx, noLink.ID, f.staff, strings.NewReader("not a video at all")); !apperr.Is(err, "invalid_video") {
		t.Fatalf("not a video: %v", err)
	}
	if _, err := f.video.Capture(ctx, noLink.ID, f.staff, 0); !apperr.Is(err, "video_not_ready") {
		t.Fatalf("no video: %v", err)
	}

	// A broken recording fails with a message, and its upload is removed.
	broken := append([]byte("\x00\x00\x00\x18ftypmp42"), bytes.Repeat([]byte{0}, 2000)...)
	if _, err := f.video.StartUpload(ctx, noLink.ID, f.staff, bytes.NewReader(broken)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.video.RunOnce(ctx); err != nil {
		t.Fatal(err)
	}
	v, _ := f.video.Get(ctx, noLink.ID)
	if v.Status != video.StatusFailed || v.Error == "" || f.files(t, "videos") != 0 {
		t.Fatalf("broken recording: %+v, %d files", v, f.files(t, "videos"))
	}

	// Too large.
	f.video.Config.MaxUploadBytes = 1000
	if _, err := f.video.StartUpload(ctx, noLink.ID, f.staff, bytes.NewReader(broken)); !apperr.Is(err, "file_too_large") {
		t.Fatalf("too large: %v", err)
	}
	if f.files(t, "videos") != 0 {
		t.Fatal("cut-off upload kept")
	}

	// The download command asks for the video only, up to 1080p.
	args := strings.Join(f.video.YTDLPArgs("/w", "dQw4w9WgXcQ"), " ")
	if !strings.Contains(args, "bv*[height<=1080]") || !strings.HasSuffix(args, "watch?v=dQw4w9WgXcQ") {
		t.Fatalf("yt-dlp args: %s", args)
	}
}

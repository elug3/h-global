package stream

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func jpeg(b byte) []byte { return []byte{0xFF, 0xD8, b, 0xFF, 0x00, b, 0xFF, 0xD9} }

func TestJPEGReaderSplitsConcatenatedImages(t *testing.T) {
	in := append(append([]byte("junk"), jpeg(1)...), jpeg(2)...)
	r := NewJPEGReader(bytes.NewReader(in))
	for _, want := range [][]byte{jpeg(1), jpeg(2)} {
		got, err := r.Next()
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("Next = %v, %v; want %v", got, err, want)
		}
	}
	if _, err := r.Next(); err == nil {
		t.Fatal("expected EOF")
	}
}

func TestBufferDropsOldFramesAndPages(t *testing.T) {
	b := NewBuffer(10 * time.Second)
	t0 := time.Now()
	for i := range 5 {
		b.Add(t0.Add(time.Duration(i)*4*time.Second), nil, jpeg(byte(i)))
	}
	// Frames at 0 s and 4 s are more than 10 s older than the one at 16 s.
	if b.Len() != 3 {
		t.Fatalf("Len = %d, want 3", b.Len())
	}
	seqs := func(fs []Frame) []int64 {
		var out []int64
		for _, f := range fs {
			out = append(out, f.Seq)
		}
		return out
	}
	if got := seqs(b.After(0, 2)); !slices.Equal(got, []int64{4, 5}) {
		t.Fatalf("newest two = %v", got)
	}
	if got := seqs(b.After(3, 10)); !slices.Equal(got, []int64{4, 5}) {
		t.Fatalf("after 3 = %v", got)
	}
	if _, ok := b.Get(1); ok {
		t.Fatal("frame 1 should be gone")
	}
}

func TestNewestSegmentFromProgramDates(t *testing.T) {
	pl := `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:1432
#EXT-X-PROGRAM-DATE-TIME:2026-11-19T09:32:03.466+00:00
#EXTINF:2.0,
https://example/sq/1432/seg.ts
#EXTINF:2.0,
https://example/sq/1433/seg.ts
#EXTINF:1.5,
https://example/sq/1434/seg.ts
`
	got, err := NewestSegment(strings.NewReader(pl))
	if err != nil {
		t.Fatal(err)
	}
	want := time.Date(2026, 11, 19, 9, 32, 7, 466_000_000, time.UTC)
	if !got.Equal(want) {
		t.Fatalf("newest = %v, want %v", got, want)
	}
	if _, err := NewestSegment(strings.NewReader("#EXTM3U\n#EXTINF:2.0,\nseg.ts\n")); err == nil {
		t.Fatal("a playlist without program dates should fail")
	}
}

func TestYouTubeArgs(t *testing.T) {
	y := &YouTube{VideoID: "9HpsJRFteJ8", Cookies: "/c.txt", FPS: 2}
	a := strings.Join(y.YTDLPArgs(), " ")
	if !strings.HasPrefix(a, "-J ") || !strings.Contains(a, "--cookies /c.txt") || !strings.HasSuffix(a, "watch?v=9HpsJRFteJ8") {
		t.Fatalf("yt-dlp args = %s", a)
	}
	f := strings.Join(y.FFmpegArgs("https://pl"), " ")
	if !strings.Contains(f, "-live_start_index -1 -i https://pl") || !strings.Contains(f, "fps=2") || !strings.HasSuffix(f, "image2pipe pipe:1") {
		t.Fatalf("ffmpeg args = %s", f)
	}
}

// fakeSource sends frames on demand; each session ends with the next error.
type fakeSource struct {
	frames chan []byte
	errs   chan error
	mu     sync.Mutex
	runs   int
}

func newFake() *fakeSource {
	return &fakeSource{frames: make(chan []byte), errs: make(chan error)}
}

func (f *fakeSource) Session(ctx context.Context, emit func([]byte, *int)) error {
	f.mu.Lock()
	f.runs++
	f.mu.Unlock()
	off := 42
	for {
		select {
		case <-ctx.Done():
			return nil
		case j := <-f.frames:
			emit(j, &off)
		case err := <-f.errs:
			return err
		}
	}
}

func testManager(sources map[string]*fakeSource) *Manager {
	m := NewManager(Config{Window: time.Minute, Idle: time.Hour, Retry: time.Millisecond, MaxRetry: time.Millisecond})
	m.NewSource = func(showID string, o Options) (Source, error) {
		if o.Source != SourceYouTube {
			return nil, ErrUnsupportedSource
		}
		return sources[o.VideoID], nil
	}
	return m
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

const show = "01a1f319-4a4e-75e6-86ba-804e3a7a19fb"

func TestManagerStreamLifecycle(t *testing.T) {
	a, b := newFake(), newFake()
	m := testManager(map[string]*fakeSource{"aaaaaaaaaaa": a, "bbbbbbbbbbb": b})

	s, err := m.Start(show, Options{Source: SourceYouTube, VideoID: "aaaaaaaaaaa"})
	if err != nil {
		t.Fatal(err)
	}
	if st := s.Status(); st.State != StateStarting || st.Receiving {
		t.Fatalf("status before frames = %+v", st)
	}
	a.frames <- jpeg(1)
	waitFor(t, "receiving", func() bool { return s.Status().Receiving })
	f, _ := s.Buffer.Latest()
	if f.OffsetSec == nil || *f.OffsetSec != 42 {
		t.Fatalf("offset = %v", f.OffsetSec)
	}

	// The same request keeps the running stream.
	if again, _ := m.Start(show, Options{Source: SourceYouTube, VideoID: "aaaaaaaaaaa"}); again != s {
		t.Fatal("same start should return the running stream")
	}

	// An input failure is retried.
	a.errs <- errors.New("network")
	waitFor(t, "retry", func() bool { a.mu.Lock(); defer a.mu.Unlock(); return a.runs == 2 })
	if st := s.Status(); st.Restarts != 1 || st.LastError != "network" {
		t.Fatalf("after failure = %+v", st)
	}

	// Another video for the same show keeps the buffered frames.
	s2, err := m.Start(show, Options{Source: SourceYouTube, VideoID: "bbbbbbbbbbb"})
	if err != nil || s2 == s || s2.Buffer != s.Buffer {
		t.Fatalf("switch: %v, same stream %v, same buffer %v", err, s2 == s, s2.Buffer == s.Buffer)
	}

	// The end of the broadcast stops retrying and keeps the frames.
	b.errs <- ErrEnded
	waitFor(t, "ended", func() bool { return s2.Status().State == StateEnded })
	if s2.Status().FramesBuffered != 1 {
		t.Fatal("frames should stay after the end")
	}

	if _, err := m.Get("01a1f319-0000-0000-0000-000000000000"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other show: %v", err)
	}
	if err := m.Stop(show); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Get(show); !errors.Is(err, ErrNotFound) {
		t.Fatalf("after stop: %v", err)
	}
}

// PRISM's listener runs without a show; the show that chooses PRISM gets its
// frames, placed by seconds since its own first frame, and letting go of it
// leaves PRISM connected.
func TestPrismListenerFeedsTheShowOnPrism(t *testing.T) {
	rtmp := newFake()
	m := testManager(nil)
	m.RTMP = rtmp
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); m.Run(ctx) }()
	defer func() { cancel(); <-done }()
	waitFor(t, "listener", func() bool { rtmp.mu.Lock(); defer rtmp.mu.Unlock(); return rtmp.runs == 1 })

	// PRISM connects before any show chose it: frames are dropped.
	rtmp.frames <- jpeg(1)
	waitFor(t, "connected", func() bool { return m.Ingest().Connected })

	s, err := m.Start(show, Options{Source: SourcePrism})
	if err != nil {
		t.Fatal(err)
	}
	if st := s.Status(); st.FramesBuffered != 0 || st.Receiving {
		t.Fatalf("before PRISM's next frame: %+v", st)
	}
	rtmp.frames <- jpeg(2)
	waitFor(t, "frame", func() bool { return s.Status().Receiving })
	if f, _ := s.Buffer.Latest(); f.OffsetSec == nil || *f.OffsetSec != 0 {
		t.Fatalf("offset = %v, want seconds since the show's first frame", f.OffsetSec)
	}
	if st := s.Status(); st.State != StateReceiving || st.FramesBuffered != 1 || st.YouTubeCopy == nil || st.YouTubeCopy.Configured {
		t.Fatalf("status: %+v", st)
	}

	// The show ends: PRISM stays connected for the next one.
	if err := m.Stop(show); err != nil {
		t.Fatal(err)
	}
	next := "01a1f319-0000-0000-0000-000000000000"
	s2, err := m.Start(next, Options{Source: SourcePrism})
	if err != nil {
		t.Fatal(err)
	}
	rtmp.frames <- jpeg(3)
	waitFor(t, "next show's frame", func() bool { return s2.Status().FramesBuffered == 1 })
	rtmp.mu.Lock()
	runs := rtmp.runs
	rtmp.mu.Unlock()
	if runs != 1 || s.Status().FramesBuffered != 1 {
		t.Fatalf("listener sessions %d (want 1), old show frames %d", runs, s.Status().FramesBuffered)
	}
}

func TestIdleStreamIsStopped(t *testing.T) {
	a := newFake()
	m := testManager(map[string]*fakeSource{"aaaaaaaaaaa": a})
	m.Config.Idle = time.Millisecond
	if _, err := m.Start(show, Options{Source: SourceYouTube, VideoID: "aaaaaaaaaaa"}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)
	m.reap()
	if _, err := m.Get(show); !errors.Is(err, ErrNotFound) {
		t.Fatalf("idle stream still there: %v", err)
	}
}

func TestWatchdogCancelsAQuietSession(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	d := newWatchdog(ctx, cancel, 40*time.Millisecond)
	for range 5 {
		time.Sleep(15 * time.Millisecond)
		d.fed()
	}
	if d.bit() || ctx.Err() != nil {
		t.Fatal("a fed watchdog must not bite")
	}
	select {
	case <-ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("a quiet session was not cancelled")
	}
	if !d.bit() {
		t.Fatal("bit() should report the cancel")
	}
}

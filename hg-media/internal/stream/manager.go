// Package stream turns a show's live stream into frames: one input at a
// time (plan 5.5), a ring buffer of the last minute, and the status Studio
// shows. PRISM's RTMP listener runs all the time; a show takes its frames
// when it chooses PRISM.
package stream

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"
)

// Inputs: the YouTube pull, or PRISM sending RTMP to hg-media.
const (
	SourceYouTube = "youtube"
	SourcePrism   = "prism"
)

// States of a stream.
const (
	StateStarting  = "starting"  // connecting, no frame yet
	StateReceiving = "receiving" // frames arriving
	StateRetrying  = "retrying"  // the input stopped; connecting again
	StateWaiting   = "waiting"   // PRISM: listening for the sender
	StateEnded     = "ended"     // the broadcast is over; frames stay until the stream is stopped
)

var (
	ErrUnsupportedSource = errors.New("unsupported source")
	ErrNotFound          = errors.New("no stream for this show")
)

// Options choose a stream's input.
type Options struct {
	Source  string
	VideoID string // youtube: the live video to pull
}

// Config is how streams run.
type Config struct {
	FFmpeg   string
	YTDLP    string
	Cookies  string
	FPS      int
	Window   time.Duration // frames kept
	Idle     time.Duration // a stream nobody asked about for this long is stopped
	Retry    time.Duration // first wait before reconnecting; doubles up to MaxRetry
	MaxRetry time.Duration

	RTMPListen  string           // host:port ffmpeg listens on for PRISM
	RTMPPublic  string           // host:port PRISM sends to
	Keys        *KeyStore        // the RTMP stream key's hash
	YouTubeURL  string           // RTMP(S) ingest, e.g. rtmps://a.rtmp.youtube.com/live2
	YouTubeKeys *YouTubeKeyStore // the channel's stream key, entered in Studio
}

// Ingest is PRISM's custom RTMP destination, without the key: that is shown
// once, by NewKey.
type Ingest struct {
	Server       string     `json:"server"`          // PRISM's "URL" field
	HasKey       bool       `json:"has_key"`         // a stream key was made
	KeyCreatedAt *time.Time `json:"key_created_at"`  // when
	YouTubeKey   bool       `json:"youtube_key_set"` // PRISM's broadcast can go on to YouTube
	Connected    bool       `json:"connected"`       // PRISM is sending right now
}

// NewIngestKey is a new stream key, shown this once.
type NewIngestKey struct {
	Server    string    `json:"server"`
	StreamKey string    `json:"stream_key"` // PRISM's "Stream key" field
	URL       string    `json:"url"`        // server and key together
	CreatedAt time.Time `json:"created_at"`
}

// Manager runs PRISM's listener and at most one show's stream: one show is
// live at a time.
type Manager struct {
	Config Config
	// NewSource builds the YouTube input; tests replace it.
	NewSource func(showID string, o Options) (Source, error)
	// RTMP is PRISM's listener. Run keeps it running, so PRISM can connect
	// whenever the broadcaster starts, before or after the show goes live.
	// Tests replace it; nil means no PRISM input.
	RTMP Source
	push *Pusher // the copy to YouTube, on while PRISM is connected

	ops      sync.Mutex // one Start or Stop at a time
	mu       sync.Mutex
	ctx      context.Context
	cur      *Stream
	listener *Stream // RTMP running, from Run
}

// NewManager returns a manager whose streams use ffmpeg and yt-dlp.
func NewManager(cfg Config) *Manager {
	m := &Manager{Config: cfg, ctx: context.Background()}
	m.NewSource = func(showID string, o Options) (Source, error) {
		if o.Source != SourceYouTube {
			return nil, ErrUnsupportedSource
		}
		return &YouTube{VideoID: o.VideoID, FFmpeg: cfg.FFmpeg, YTDLP: cfg.YTDLP, Cookies: cfg.Cookies, FPS: cfg.FPS}, nil
	}
	if cfg.Keys == nil {
		m.Config.Keys = &KeyStore{}
	}
	if cfg.YouTubeKeys == nil {
		m.Config.YouTubeKeys = &YouTubeKeyStore{}
	}
	yt := m.Config.YouTubeKeys
	m.push = &Pusher{FFmpeg: cfg.FFmpeg, Target: func() string {
		if k := yt.Get(); k != "" {
			return cfg.YouTubeURL + "/" + k
		}
		return ""
	}}
	m.RTMP = &Prism{FFmpeg: cfg.FFmpeg, Listen: cfg.RTMPListen, Keys: m.Config.Keys, FPS: cfg.FPS, Push: m.push}
	return m
}

func (m *Manager) server() string { return "rtmp://" + m.Config.RTMPPublic + "/live" }

// Ingest returns PRISM's destination without the key, and whether PRISM is
// sending.
func (m *Manager) Ingest() Ingest {
	in := Ingest{Server: m.server(), YouTubeKey: m.Config.YouTubeKeys.Get() != ""}
	if has, at := m.Config.Keys.Info(); has {
		in.HasKey, in.KeyCreatedAt = true, &at
	}
	m.mu.Lock()
	l := m.listener
	m.mu.Unlock()
	if l != nil {
		in.Connected = l.Status().Receiving
	}
	return in
}

// NewKey makes a stream key, replacing the old one, and drops a sender still
// using the old one.
func (m *Manager) NewKey() (NewIngestKey, error) {
	key, err := m.Config.Keys.New(time.Now())
	if err != nil {
		return NewIngestKey{}, err
	}
	if k, ok := m.RTMP.(interface{ Kick() }); ok {
		k.Kick()
	}
	_, at := m.Config.Keys.Info()
	slog.Info("rtmp stream key replaced")
	return NewIngestKey{Server: m.server(), StreamKey: key, URL: m.server() + "/" + key, CreatedAt: at}, nil
}

// YouTubeKey describes the saved YouTube stream key without revealing it.
func (m *Manager) YouTubeKey() YouTubeKeyInfo { return m.Config.YouTubeKeys.Info() }

// SetYouTubeKey saves the channel's YouTube stream key ("" removes it). A copy
// that is running starts again with it.
func (m *Manager) SetYouTubeKey(key string) error {
	if err := m.Config.YouTubeKeys.Set(key, time.Now()); err != nil {
		return err
	}
	m.push.Restart()
	slog.Info("youtube stream key saved", "set", key != "")
	return nil
}

// Run keeps PRISM's listener running and stops idle streams until ctx ends,
// then stops both.
func (m *Manager) Run(ctx context.Context) {
	m.mu.Lock()
	m.ctx = ctx
	var l *Stream
	if m.RTMP != nil {
		l = newStream("", SourcePrism, "", nil, m.RTMP)
		l.state = StateWaiting
		l.sink = m.route
		m.listener = l
	}
	m.mu.Unlock()
	if l != nil {
		go l.run(ctx, m.Config.Retry, m.Config.MaxRetry)
	}
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			m.ops.Lock()
			m.stopCurrent()
			m.ops.Unlock()
			if l != nil {
				<-l.done
			}
			return
		case <-t.C:
			m.reap()
		}
	}
}

// route hands a frame from PRISM to the show that chose PRISM. With no such
// show, the frame is dropped: PRISM may connect before the show starts.
func (m *Manager) route(at time.Time, jpeg []byte) {
	m.mu.Lock()
	cur := m.cur
	m.mu.Unlock()
	if cur != nil && cur.via != nil {
		cur.feed(at, jpeg)
	}
}

// reap stops the stream when nobody has asked about it for Config.Idle,
// unless frames are still arriving. The copy to YouTube does not depend on
// it: that follows PRISM's connection.
func (m *Manager) reap() {
	m.mu.Lock()
	cur := m.cur
	m.mu.Unlock()
	if cur != nil && time.Since(cur.lastUsed()) > m.Config.Idle && !cur.Status().Receiving {
		slog.Info("stream idle, stopping", "show", cur.ShowID)
		_ = m.Stop(cur.ShowID)
	}
}

// Start runs the show's stream from the chosen input, replacing any other
// stream. The same input again keeps the running stream. Neither choosing nor
// stopping touches PRISM's connection or its copy to YouTube: the listener
// runs on its own. A new input for the same show keeps the frames already
// buffered.
func (m *Manager) Start(showID string, o Options) (*Stream, error) {
	m.ops.Lock()
	defer m.ops.Unlock()
	m.mu.Lock()
	cur, l := m.cur, m.listener
	m.mu.Unlock()
	if o.Source == SourcePrism && l == nil {
		return nil, ErrUnsupportedSource
	}
	if cur != nil && cur.ShowID == showID && cur.Source == o.Source && cur.VideoID == o.VideoID && cur.Status().State != StateEnded {
		cur.touch()
		return cur, nil
	}
	var src Source
	if o.Source != SourcePrism {
		var err error
		if src, err = m.NewSource(showID, o); err != nil {
			return nil, err
		}
	}
	var buf *Buffer
	if cur != nil && cur.ShowID == showID {
		buf = cur.Buffer
	}
	m.stopCurrent()
	if buf == nil {
		buf = NewBuffer(m.Config.Window)
	}
	s := newStream(showID, o.Source, o.VideoID, buf, src)
	if src == nil {
		// PRISM: frames come from the listener through route.
		s.via, s.push, s.state = l, m.push, StateWaiting
		s.cancel = func() {}
		close(s.done)
	}
	m.mu.Lock()
	if src != nil {
		ctx, cancel := context.WithCancel(m.ctx)
		s.cancel = cancel
		go s.run(ctx, m.Config.Retry, m.Config.MaxRetry)
	}
	m.cur = s
	m.mu.Unlock()
	slog.Info("stream started", "show", showID, "source", o.Source, "video", o.VideoID)
	return s, nil
}

// Get returns the show's stream and counts the request as use.
func (m *Manager) Get(showID string) (*Stream, error) {
	m.mu.Lock()
	cur := m.cur
	m.mu.Unlock()
	if cur == nil || cur.ShowID != showID {
		return nil, ErrNotFound
	}
	cur.touch()
	return cur, nil
}

// Stop ends the show's stream and drops its frames.
func (m *Manager) Stop(showID string) error {
	m.ops.Lock()
	defer m.ops.Unlock()
	m.mu.Lock()
	cur := m.cur
	m.mu.Unlock()
	if cur == nil || cur.ShowID != showID {
		return ErrNotFound
	}
	m.stopCurrent()
	return nil
}

func (m *Manager) stopCurrent() {
	m.mu.Lock()
	cur := m.cur
	m.cur = nil
	m.mu.Unlock()
	if cur == nil {
		return
	}
	cur.cancel()
	<-cur.done
	slog.Info("stream stopped", "show", cur.ShowID)
}

// Stream is one show's input and its frames. A show on PRISM has no input of
// its own: via is the listener, which feeds it. The listener itself is a
// Stream with no show and no buffer, whose frames go to sink.
type Stream struct {
	ShowID  string
	Source  string
	VideoID string
	Buffer  *Buffer

	src    Source
	via    *Stream
	push   *Pusher
	sink   func(at time.Time, jpeg []byte)
	cancel context.CancelFunc
	done   chan struct{}

	mu        sync.Mutex
	first     time.Time // PRISM: the show's first frame, the replay's second 0
	state     string
	startedAt time.Time
	lastFrame time.Time
	used      time.Time
	restarts  int
	lastErr   string
}

func newStream(showID, source, videoID string, buf *Buffer, src Source) *Stream {
	now := time.Now()
	return &Stream{ShowID: showID, Source: source, VideoID: videoID, Buffer: buf, src: src,
		done: make(chan struct{}), state: StateStarting, startedAt: now, used: now}
}

// feed adds a frame from PRISM, placed in the replay by seconds since the
// show's first frame: when YouTube's broadcast began, to within a second or
// two, whether PRISM sends to YouTube itself or through the copy.
func (s *Stream) feed(at time.Time, jpeg []byte) {
	s.mu.Lock()
	if s.first.IsZero() {
		s.first = at
	}
	sec := max(int(at.Sub(s.first)/time.Second), 0)
	s.lastFrame, s.state = at, StateReceiving
	s.mu.Unlock()
	s.Buffer.Add(at, &sec, jpeg)
}

func (s *Stream) run(ctx context.Context, retry, maxRetry time.Duration) {
	defer close(s.done)
	_, listens := s.src.(interface{ Listens() })
	wait := retry
	for {
		got := false
		err := s.src.Session(ctx, func(jpeg []byte, offset *int) {
			now := time.Now()
			if s.sink != nil {
				s.sink(now, jpeg)
			} else {
				s.Buffer.Add(now, offset, jpeg)
			}
			got = true
			s.mu.Lock()
			s.lastFrame, s.state = now, StateReceiving
			s.mu.Unlock()
		})
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, ErrEnded) {
			s.mu.Lock()
			s.state, s.lastErr = StateEnded, ""
			s.mu.Unlock()
			slog.Info("stream ended", "show", s.ShowID)
			return
		}
		if listens {
			// The sender left or was refused: listen again at once.
			s.mu.Lock()
			s.state = StateWaiting
			if err != nil {
				s.lastErr = err.Error()
				s.restarts++
			}
			s.mu.Unlock()
			if err != nil {
				slog.Warn("rtmp session ended", "show", s.ShowID, "err", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(300 * time.Millisecond):
			}
			continue
		}
		if got {
			wait = retry
		}
		msg := "the input stopped"
		if err != nil {
			msg = err.Error()
		}
		s.mu.Lock()
		s.state, s.lastErr = StateRetrying, msg
		s.restarts++
		s.mu.Unlock()
		slog.Warn("stream input stopped, retrying", "show", s.ShowID, "in", wait, "err", msg)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, maxRetry)
	}
}

func (s *Stream) touch() {
	s.mu.Lock()
	s.used = time.Now()
	s.mu.Unlock()
}

func (s *Stream) lastUsed() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.used
}

// Status is what Studio shows about a stream.
type Status struct {
	ShowID         string      `json:"show_id"`
	Source         string      `json:"source"`
	YouTubeVideoID string      `json:"youtube_video_id,omitempty"`
	State          string      `json:"state"`
	Receiving      bool        `json:"receiving"`
	StartedAt      time.Time   `json:"started_at"`
	LastFrameAt    *time.Time  `json:"last_frame_at"`
	FramesBuffered int         `json:"frames_buffered"`
	DelaySec       *int        `json:"delay_sec"` // behind the camera, when known
	Restarts       int         `json:"restarts"`
	LastError      string      `json:"last_error"`
	YouTubeCopy    *PushStatus `json:"youtube_copy"` // PRISM only: the copy of PRISM's broadcast to YouTube
}

// receivingWithin is how recent the last frame must be to count as receiving.
// YouTube delivers a segment (2–5 s) at a time.
const receivingWithin = 15 * time.Second

func (s *Stream) Status() Status {
	var via Status
	if s.via != nil {
		via = s.via.Status()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	st := Status{ShowID: s.ShowID, Source: s.Source, YouTubeVideoID: s.VideoID, State: s.state,
		StartedAt: s.startedAt, Restarts: s.restarts, LastError: s.lastErr}
	if s.Buffer != nil {
		st.FramesBuffered = s.Buffer.Len()
	}
	if !s.lastFrame.IsZero() {
		t := s.lastFrame
		st.LastFrameAt = &t
		st.Receiving = s.state == StateReceiving && time.Since(t) < receivingWithin
	}
	if s.via != nil {
		// PRISM's connection is the listener's.
		st.Receiving = st.Receiving && via.Receiving
		st.State = StateWaiting
		if st.Receiving {
			st.State = StateReceiving
		}
		st.Restarts, st.LastError = via.Restarts, via.LastError
	}
	if d, ok := s.src.(interface{ DelaySec() *int }); ok {
		st.DelaySec = d.DelaySec()
	}
	if s.push != nil {
		ps := s.push.Status()
		st.YouTubeCopy = &ps
	}
	return st
}

package stream

import (
	"context"
	"io"
	"log/slog"
	"os/exec"
	"sync"
	"time"
)

// Pusher copies PRISM's broadcast to YouTube, unchanged, for as long as PRISM
// is connected (plan 5.5): a broadcast that comes in through PRISM always goes
// out to YouTube. It runs its own ffmpeg, fed MPEG-TS through stdin, so a
// YouTube failure never stops the frames; when it falls behind, chunks are
// dropped instead of slowing the ingest.
type Pusher struct {
	FFmpeg string
	// Target is the full RTMP(S) URL with the stream key, read at every
	// connect; "" while no YouTube stream key is saved.
	Target func() string

	mu       sync.Mutex
	enabled  bool
	in       chan []byte
	running  bool
	restarts int
	lastErr  string
	dropped  int
	stop     context.CancelFunc
	done     chan struct{}
}

// PushStatus is what Studio shows about the copy to YouTube.
type PushStatus struct {
	Configured bool   `json:"configured"` // a YouTube stream key is saved
	Enabled    bool   `json:"enabled"`    // PRISM is connected, so the copy should run
	Running    bool   `json:"running"`
	Restarts   int    `json:"restarts"`
	Dropped    int    `json:"dropped_chunks"`
	LastError  string `json:"last_error"`
}

// PushArgs reads MPEG-TS from stdin and sends it to target as FLV.
func (p *Pusher) PushArgs(target string) []string {
	return []string{"-hide_banner", "-loglevel", "warning", "-nostats",
		"-fflags", "nobuffer", "-analyzeduration", "1000000", "-probesize", "1000000",
		"-f", "mpegts", "-i", "pipe:0", "-c", "copy", "-f", "flv", target}
}

func (p *Pusher) target() string {
	if p.Target == nil {
		return ""
	}
	return p.Target()
}

// SetEnabled starts or stops the copy: on while PRISM is connected.
func (p *Pusher) SetEnabled(on bool) {
	p.mu.Lock()
	if on == p.enabled {
		p.mu.Unlock()
		return
	}
	p.enabled = on
	if on {
		ctx, cancel := context.WithCancel(context.Background())
		p.in, p.stop, p.done = make(chan []byte, 256), cancel, make(chan struct{})
		in, done := p.in, p.done
		p.mu.Unlock()
		go func() { defer close(done); p.loop(ctx, in) }()
		return
	}
	stop, done := p.stop, p.done
	p.in, p.running = nil, false
	p.mu.Unlock()
	stop()
	<-done
}

// Restart begins a new copy, so YouTube gets a clean stream rather than one
// with a jump in its timestamps, or uses a stream key that was just changed.
func (p *Pusher) Restart() {
	p.mu.Lock()
	on := p.enabled
	p.mu.Unlock()
	if on {
		p.SetEnabled(false)
		p.SetEnabled(true)
	}
}

// Send queues a chunk of MPEG-TS; it never blocks.
func (p *Pusher) Send(chunk []byte) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.in == nil {
		return
	}
	select {
	case p.in <- chunk:
	default:
		p.dropped++
	}
}

// Status reports the copy's state.
func (p *Pusher) Status() PushStatus {
	p.mu.Lock()
	defer p.mu.Unlock()
	return PushStatus{Configured: p.target() != "", Enabled: p.enabled, Running: p.running, Restarts: p.restarts, Dropped: p.dropped, LastError: p.lastErr}
}

// loop runs ffmpeg and restarts it when YouTube drops the connection.
func (p *Pusher) loop(ctx context.Context, in <-chan []byte) {
	wait := time.Second
	for ctx.Err() == nil {
		target := p.target()
		if target == "" {
			// No YouTube stream key: drop PRISM's video until one is saved
			// (saving it restarts the copy).
			p.mu.Lock()
			p.lastErr = "no YouTube stream key"
			p.mu.Unlock()
			for {
				select {
				case <-ctx.Done():
					return
				case <-in:
				}
			}
		}
		err := p.session(ctx, in, target)
		if ctx.Err() != nil {
			return
		}
		p.mu.Lock()
		p.running = false
		p.restarts++
		if err != nil {
			p.lastErr = err.Error()
		}
		p.mu.Unlock()
		slog.Warn("youtube copy stopped, restarting", "in", wait, "err", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, 15*time.Second)
	}
}

func (p *Pusher) session(ctx context.Context, in <-chan []byte, target string) error {
	cmd := exec.CommandContext(ctx, p.FFmpeg, p.PushArgs(target)...)
	cmd.WaitDelay = 2 * time.Second
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	var stderr lastLines
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	p.mu.Lock()
	p.running, p.lastErr = true, ""
	p.mu.Unlock()
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()
	for {
		select {
		case <-ctx.Done():
			_ = stdin.Close()
			<-exited
			return nil
		case err := <-exited:
			return describe(err, &stderr)
		case chunk := <-in:
			if _, err := stdin.Write(chunk); err != nil {
				_ = stdin.Close()
				return describe(<-exited, &stderr)
			}
		}
	}
}

func describe(err error, stderr *lastLines) error {
	if err == nil {
		err = io.ErrUnexpectedEOF
	}
	return errorString(stderr.last(err))
}

type errorString string

func (e errorString) Error() string { return string(e) }

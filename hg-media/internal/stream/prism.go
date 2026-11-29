package stream

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// ErrWrongKey means a sender used another stream key; it was dropped before
// any of its frames or video was used.
var ErrWrongKey = errors.New("a sender used a wrong stream key")

// errKeyChanged ends the session of a sender whose key was just replaced.
var errKeyChanged = errors.New("the stream key was replaced; the sender was dropped")

// Prism receives the broadcast from PRISM Live Studio over RTMP. ffmpeg
// listens for one sender, decodes frames to stdout and copies the original
// stream as MPEG-TS to a second pipe for the optional copy to YouTube.
//
// The key is checked here, not by ffmpeg, because only its hash is kept.
// ffmpeg expects a random name no sender knows, so it logs every sender's key
// ("Unexpected stream KEY, expecting …") and carries on; nothing from either
// pipe is read until that key has been checked against Keys. ffmpeg writes
// the line before its first frame, so the wait cannot get stuck.
type Prism struct {
	FFmpeg string
	Listen string // host:port
	Keys   *KeyStore
	FPS    int
	Push   *Pusher // the copy to YouTube, on while a sender is connected

	once   sync.Once
	expect string // the name ffmpeg expects: random, never sent

	mu     sync.Mutex
	kick   context.CancelFunc // ends the current session
	sender bool               // the session's sender passed the key check
	kicked bool
}

// Kick drops the current sender, so a replaced key stops working at once.
// While no sender is connected there is nothing to drop: the next one is
// checked against the new key.
func (p *Prism) Kick() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.kick != nil && p.sender {
		p.kicked = true
		p.kick()
	}
}

func (p *Prism) placeholder() string {
	p.once.Do(func() {
		b := make([]byte, 16)
		_, _ = rand.Read(b)
		p.expect = "x" + hex.EncodeToString(b)
	})
	return p.expect
}

// Listens marks an input that waits for a sender: after a sender leaves, the
// stream listens again at once instead of backing off.
func (p *Prism) Listens() {}

// IngestArgs listens for the sender and writes JPEG frames to pipe:1 and the
// unchanged stream to pipe:3.
//
// The tiny probe matters: with ffmpeg's default 5 MB probe, a stream with
// audio stays about 2 s behind for the whole connection (measured: 2.7 s
// against 0.4-0.8 s). FLV announces its streams up front, so the copy still
// carries the audio.
func (p *Prism) IngestArgs() []string {
	fps := p.FPS
	if fps <= 0 {
		fps = 2
	}
	return []string{"-hide_banner", "-loglevel", "info", "-nostats",
		"-fflags", "nobuffer", "-probesize", "32", "-analyzeduration", "1000000",
		"-listen", "1", "-i", fmt.Sprintf("rtmp://%s/live/%s", p.Listen, p.placeholder()),
		"-map", "0:v:0", "-vf", fmt.Sprintf("fps=%d", fps), "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe", "pipe:1",
		"-map", "0:v:0", "-map", "0:a?", "-c", "copy", "-f", "mpegts", "pipe:3"}
}

// Verdict reads ffmpeg's log until it decides about the sender: nil when the
// key ffmpeg logged passes check, ErrWrongKey when it does not (or the input
// opened with no key logged), or io.EOF when ffmpeg ended first. The log goes
// to tail without the key.
func Verdict(log io.Reader, tail io.Writer, check func(key string) bool) (<-chan error, func()) {
	out := make(chan error, 1)
	done := make(chan struct{})
	go func() {
		defer close(done)
		sc := bufio.NewScanner(log)
		decided := false
		for sc.Scan() {
			line := sc.Text()
			_, rest, sent := strings.Cut(line, "Unexpected stream ")
			key, _, _ := strings.Cut(rest, ", expecting")
			if sent {
				line = "[rtmp] a sender connected"
			}
			_, _ = tail.Write([]byte(line + "\n"))
			if decided {
				continue
			}
			switch {
			case sent:
				decided = true
				if check(key) {
					out <- nil
				} else {
					out <- ErrWrongKey
				}
			case strings.HasPrefix(line, "Input #0"):
				decided = true
				out <- ErrWrongKey
			}
		}
		if !decided {
			out <- io.EOF
		}
	}()
	return out, func() { <-done }
}

func (p *Prism) Session(ctx context.Context, emit func([]byte, *int)) error {
	copyR, copyW, err := os.Pipe()
	if err != nil {
		return err
	}
	defer copyR.Close()
	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	p.mu.Lock()
	p.kick, p.sender, p.kicked = cancel, false, false
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		p.kick = nil
		p.mu.Unlock()
	}()
	cmd := exec.CommandContext(sctx, p.FFmpeg, p.IngestArgs()...)
	cmd.WaitDelay = 2 * time.Second
	cmd.ExtraFiles = []*os.File{copyW} // fd 3
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		copyW.Close()
		return err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		copyW.Close()
		return err
	}
	if err := cmd.Start(); err != nil {
		copyW.Close()
		return fmt.Errorf("start ffmpeg: %w", err)
	}
	copyW.Close() // ffmpeg holds its own copy

	var tail lastLines
	verdict, logDone := Verdict(stderr, &tail, p.Keys.Check)
	var v error
	select {
	case v = <-verdict:
	case <-sctx.Done():
	}
	if sctx.Err() != nil || v != nil {
		cancel()
		_, _ = io.Copy(io.Discard, stdout)
		_, _ = io.Copy(io.Discard, copyR)
		logDone()
		_ = cmd.Wait()
		switch {
		case ctx.Err() != nil:
			return nil
		case p.wasKicked():
			return errKeyChanged
		case errors.Is(v, ErrWrongKey):
			return ErrWrongKey
		default:
			return fmt.Errorf("ffmpeg: %s", tail.last(errors.New("stopped before a sender connected")))
		}
	}

	// The right sender: the copy to YouTube starts afresh and runs until the
	// sender leaves, then frames flow. A sender whose connection hangs without
	// closing is dropped after a minute, so PRISM can connect again.
	p.mu.Lock()
	p.sender = true
	p.mu.Unlock()
	dog := newWatchdog(sctx, cancel, prismStall)
	if p.Push != nil {
		p.Push.SetEnabled(false)
		p.Push.SetEnabled(true)
	}
	copied := make(chan struct{})
	go func() {
		defer close(copied)
		buf := make([]byte, 64<<10)
		for {
			n, err := copyR.Read(buf)
			if n > 0 && p.Push != nil {
				p.Push.Send(append([]byte(nil), buf[:n]...))
			}
			if err != nil {
				return
			}
		}
	}()
	frames := NewJPEGReader(stdout)
	for {
		img, err := frames.Next()
		if err != nil {
			break
		}
		dog.fed()
		emit(img, nil) // the show's stream places it in the replay
	}
	err = cmd.Wait()
	<-copied
	if p.Push != nil {
		p.Push.SetEnabled(false)
	}
	logDone()
	if ctx.Err() != nil {
		return nil
	}
	if p.wasKicked() {
		return errKeyChanged
	}
	if dog.bit() {
		return fmt.Errorf("no frames from PRISM for %s", prismStall)
	}
	if err != nil {
		return fmt.Errorf("ffmpeg: %s", tail.last(err))
	}
	return nil // the sender left; listen again
}

const prismStall = time.Minute

func (p *Prism) wasKicked() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.kicked
}

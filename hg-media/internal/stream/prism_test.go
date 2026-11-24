package stream

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestPrismIngestArgs(t *testing.T) {
	p := &Prism{Listen: "0.0.0.0:1935", FPS: 8}
	a := strings.Join(p.IngestArgs(), " ")
	// A full-size probe keeps a stream with audio about 2 s behind.
	// ffmpeg expects a random name, so it logs every sender's key.
	if !strings.Contains(a, "-probesize 32 ") || len(p.placeholder()) != 33 ||
		!strings.Contains(a, "-listen 1 -i rtmp://0.0.0.0:1935/live/"+p.placeholder()+" ") ||
		!strings.Contains(a, "fps=8") || !strings.HasSuffix(a, "-f mpegts pipe:3") {
		t.Fatalf("args: %s", a)
	}
}

func TestKeyStoreKeepsOnlyTheHash(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "rtmp-key.json")
	k, err := LoadKeyStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if has, _ := k.Info(); has || k.Check("") {
		t.Fatal("no key yet")
	}
	a, err := k.New(time.Now())
	if err != nil || len(a) != 32 || !k.Check(a) || k.Check(a+"x") {
		t.Fatalf("key %q: %v", a, err)
	}
	raw, _ := os.ReadFile(path)
	if strings.Contains(string(raw), a) {
		t.Fatal("the key itself was written to disk")
	}
	again, err := LoadKeyStore(path)
	if err != nil || !again.Check(a) {
		t.Fatalf("after a restart: %v", err)
	}
	b, _ := again.New(time.Now())
	if a == b || again.Check(a) || !again.Check(b) {
		t.Fatal("a new key must replace the old one")
	}
}

func TestYouTubeKeyStore(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "youtube-key.json")
	k, _ := LoadYouTubeKeyStore(path)
	if k.Info().Set || k.Get() != "" {
		t.Fatal("no key yet")
	}
	if err := k.Set("bad key!", time.Now()); !errors.Is(err, ErrBadYouTubeKey) {
		t.Fatalf("bad key: %v", err)
	}
	if err := k.Set("  abcd-efgh-ijkl-mnop-qrst ", time.Now()); err != nil {
		t.Fatal(err)
	}
	if i := k.Info(); !i.Set || i.Hint != "…qrst" || i.SavedAt == nil {
		t.Fatalf("info: %+v", i)
	}
	if st, _ := os.Stat(path); st == nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("file mode: %v", st)
	}
	again, _ := LoadYouTubeKeyStore(path)
	if again.Get() != "abcd-efgh-ijkl-mnop-qrst" {
		t.Fatalf("after a restart: %q", again.Get())
	}
	if err := again.Set("", time.Now()); err != nil || again.Info().Set {
		t.Fatalf("remove: %v", err)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the file should be gone")
	}
}

func TestVerdict(t *testing.T) {
	right := func(key string) bool { return key == "s3cretkey" }
	cases := map[string]error{
		"Opening...\n[rtmp @ 0x1] Unexpected stream wrongkey, expecting xabc\nInput #0, flv, from 'rtmp://x'\n":  ErrWrongKey,
		"Opening...\n[rtmp @ 0x1] Unexpected stream s3cretkey, expecting xabc\nInput #0, flv, from 'rtmp://x'\n": nil,
		// The placeholder itself: no key was logged, so it is refused.
		"Opening...\nInput #0, flv, from 'rtmp://x'\n  Duration: N/A\n": ErrWrongKey,
		"Opening...\nrtmp://x: Connection refused\n":                    io.EOF,
	}
	for log, want := range cases {
		var tail lastLines
		got, wait := Verdict(strings.NewReader(log), &tail, right)
		if err := <-got; !errors.Is(err, want) && err != want {
			t.Errorf("%q: got %v, want %v", log, err, want)
		}
		wait()
		if !strings.Contains(string(tail.buf), "Opening...") || strings.Contains(string(tail.buf), "key,") {
			t.Errorf("log kept wrongly (it must not hold the key): %q", tail.buf)
		}
	}
}

func freePort(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().String()
}

// push sends a 6-second test broadcast like PRISM's.
func push(t *testing.T, url string) *exec.Cmd {
	t.Helper()
	cmd := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-re",
		"-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-f", "lavfi", "-i", "sine",
		"-t", "6", "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-g", "30",
		"-c:a", "aac", "-f", "flv", url)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	return cmd
}

// With ffmpeg: the right key gives frames and, with no one asking, a copy to
// "YouTube" (another ffmpeg listening on RTMP); a wrong key gives neither.
func TestPrismWithFFmpeg(t *testing.T) {
	if testing.Short() {
		t.Skip("runs ffmpeg")
	}
	if out, err := exec.Command("ffmpeg", "-hide_banner", "-protocols").Output(); err != nil || !strings.Contains(string(out), "rtmp") {
		t.Skip("ffmpeg with RTMP is not installed")
	}

	// The fake YouTube writes what it receives to a file.
	ytAddr := freePort(t)
	got := filepath.Join(t.TempDir(), "youtube.ts")
	yt := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-listen", "1",
		"-i", "rtmp://"+ytAddr+"/live2/yt-key", "-c", "copy", "-f", "mpegts", got)
	if err := yt.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = yt.Process.Kill(); _ = yt.Wait() }()

	addr := freePort(t)
	keys := &KeyStore{}
	key, _ := keys.New(time.Now())
	p := &Prism{FFmpeg: "ffmpeg", Listen: addr, Keys: keys, FPS: 2,
		Push: &Pusher{FFmpeg: "ffmpeg", Target: func() string { return "rtmp://" + ytAddr + "/live2/yt-key" }}}
	defer p.Push.SetEnabled(false)

	session := func(key string, kickAfter time.Duration) (int, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		var mu sync.Mutex
		frames := 0
		done := make(chan error, 1)
		go func() {
			done <- p.Session(ctx, func([]byte, *int) { mu.Lock(); frames++; mu.Unlock() })
		}()
		time.Sleep(700 * time.Millisecond) // ffmpeg is listening
		sender := push(t, fmt.Sprintf("rtmp://%s/live/%s", addr, key))
		if kickAfter > 0 {
			time.Sleep(kickAfter)
			p.Kick()
		}
		err := <-done
		_ = sender.Process.Kill()
		_ = sender.Wait()
		mu.Lock()
		defer mu.Unlock()
		return frames, err
	}

	if n, err := session("wrong-key", 0); !errors.Is(err, ErrWrongKey) || n != 0 {
		t.Fatalf("wrong key: %d frames, %v", n, err)
	}
	if st, _ := os.Stat(got); st != nil && st.Size() > 0 {
		t.Fatal("a wrong key's video reached YouTube")
	}

	n, err := session(key, 0)
	if err != nil || n < 6 {
		t.Fatalf("right key: %d frames, %v", n, err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if st, _ := os.Stat(got); st != nil && st.Size() > 100_000 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the copy did not reach YouTube: %+v", p.Push.Status())
		}
		time.Sleep(100 * time.Millisecond)
	}

	if p.Push.Status().Enabled {
		t.Fatal("the copy should stop when PRISM leaves")
	}

	// A new key drops the sender still using the old one.
	if n, err := session(key, 2*time.Second); !errors.Is(err, errKeyChanged) || n == 0 {
		t.Fatalf("kicked sender: %d frames, %v", n, err)
	}
}

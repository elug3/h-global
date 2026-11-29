package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/elug3/h-global/hg-media/internal/stream"
)

const (
	token = "test-token-0123456789"
	show  = "01a1f319-4a4e-75e6-86ba-804e3a7a19fb"
)

// oneFrame sends one frame, then waits until the stream is stopped.
type oneFrame struct{}

func (oneFrame) Session(ctx context.Context, emit func([]byte, *int)) error {
	off := 7
	emit([]byte{0xFF, 0xD8, 1, 0xFF, 0xD9}, &off)
	<-ctx.Done()
	return nil
}

func server(t *testing.T) *httptest.Server {
	m := stream.NewManager(stream.Config{Window: time.Minute, Idle: time.Hour, Retry: time.Millisecond, MaxRetry: time.Millisecond,
		RTMPPublic: "media.test:1935"})
	m.NewSource = func(showID string, o stream.Options) (stream.Source, error) { return oneFrame{}, nil }
	srv := httptest.NewServer((&Handler{Token: token, Streams: m}).Routes())
	t.Cleanup(func() {
		_ = m.Stop(show)
		srv.Close()
	})
	return srv
}

func do(t *testing.T, srv *httptest.Server, method, path, body, auth string) (int, map[string]any, []byte) {
	t.Helper()
	req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", "Bearer "+auth)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	return res.StatusCode, m, raw
}

func TestAPI(t *testing.T) {
	srv := server(t)
	base := "/v1/streams/" + show

	if code, body, _ := do(t, srv, "GET", base, "", "wrong"); code != 401 || body["error"] != "unauthorized" {
		t.Fatalf("wrong token: %d %v", code, body)
	}
	if code, body, _ := do(t, srv, "GET", "/v1/streams/nope", "", token); code != 400 || body["error"] != "invalid_show" {
		t.Fatalf("bad show: %d %v", code, body)
	}
	if code, body, _ := do(t, srv, "GET", base, "", token); code != 404 || body["error"] != "stream_not_found" {
		t.Fatalf("no stream: %d %v", code, body)
	}
	if code, body, _ := do(t, srv, "PUT", base, `{"source":"youtube"}`, token); code != 422 || body["error"] != "no_youtube_link" {
		t.Fatalf("no video: %d %v", code, body)
	}
	if code, body, _ := do(t, srv, "PUT", base, `{"source":"obs"}`, token); code != 422 || body["error"] != "unsupported_source" {
		t.Fatalf("obs: %d %v", code, body)
	}
	// The YouTube stream key: saved once, shown only as its last four characters.
	if code, body, _ := do(t, srv, "GET", "/v1/youtube-key", "", token); code != 200 || body["set"] != false {
		t.Fatalf("youtube key: %d %v", code, body)
	}
	if code, body, _ := do(t, srv, "PUT", "/v1/youtube-key", `{"stream_key":"no spaces!"}`, token); code != 422 || body["error"] != "invalid_youtube_key" {
		t.Fatalf("bad youtube key: %d %v", code, body)
	}
	if code, body, raw := do(t, srv, "PUT", "/v1/youtube-key", `{"stream_key":"abcd-efgh-ijkl-mnop-qrst"}`, token); code != 200 ||
		body["set"] != true || body["hint"] != "…qrst" || strings.Contains(string(raw), "abcd") {
		t.Fatalf("save youtube key: %d %s", code, raw)
	}
	if _, body, _ := do(t, srv, "GET", "/v1/ingest", "", token); body["youtube_key_set"] != true {
		t.Fatalf("ingest should say the copy can run: %v", body)
	}
	if code, _, _ := do(t, srv, "DELETE", "/v1/youtube-key", "", token); code != 204 {
		t.Fatalf("delete youtube key: %d", code)
	}
	if code, body, _ := do(t, srv, "GET", "/v1/ingest", "", token); code != 200 || body["server"] != "rtmp://media.test:1935/live" ||
		body["has_key"] != false || body["key_created_at"] != nil || body["youtube_key_set"] != false || body["connected"] != false {
		t.Fatalf("ingest: %d %v", code, body)
	}
	if code, _, _ := do(t, srv, "POST", "/v1/ingest/key", "", "wrong"); code != 401 {
		t.Fatalf("new key without the token: %d", code)
	}
	// The key is shown when made, and never again.
	code, body, raw := do(t, srv, "POST", "/v1/ingest/key", "", token)
	key, _ := body["stream_key"].(string)
	if code != 201 || len(key) != 32 || body["url"] != "rtmp://media.test:1935/live/"+key {
		t.Fatalf("new key: %d %v", code, body)
	}
	code, body, raw = do(t, srv, "GET", "/v1/ingest", "", token)
	if code != 200 || body["has_key"] != true || body["key_created_at"] == nil || strings.Contains(string(raw), key) {
		t.Fatalf("ingest after a key: %d %s", code, raw)
	}
	if _, body, _ := do(t, srv, "POST", "/v1/ingest/key", "", token); body["stream_key"] == key {
		t.Fatal("a new key must differ")
	}
	code, body, _ = do(t, srv, "PUT", base, `{"source":"youtube","youtube_video_id":"9HpsJRFteJ8"}`, token)
	if code != 200 || body["source"] != "youtube" || body["youtube_video_id"] != "9HpsJRFteJ8" {
		t.Fatalf("start: %d %v", code, body)
	}

	var items []any
	deadline := time.Now().Add(2 * time.Second)
	for len(items) == 0 && time.Now().Before(deadline) {
		_, body, _ = do(t, srv, "GET", base+"/frames?limit=5", "", token)
		items, _ = body["items"].([]any)
	}
	if len(items) != 1 {
		t.Fatalf("frames: %v", body)
	}
	f := items[0].(map[string]any)
	if f["seq"] != float64(1) || f["offset_sec"] != float64(7) {
		t.Fatalf("frame info: %v", f)
	}
	if code, _, raw := do(t, srv, "GET", base+"/frames/1", "", token); code != 200 || len(raw) != 5 {
		t.Fatalf("frame: %d %d bytes", code, len(raw))
	}
	if code, body, _ := do(t, srv, "GET", base+"/frames/99", "", token); code != 404 || body["error"] != "frame_not_found" {
		t.Fatalf("missing frame: %d %v", code, body)
	}
	if code, body, _ := do(t, srv, "GET", base, "", token); code != 200 || body["receiving"] != true || body["frames_buffered"] != float64(1) {
		t.Fatalf("status: %d %v", code, body)
	}
	if code, _, _ := do(t, srv, "DELETE", base, "", token); code != 204 {
		t.Fatalf("stop: %d", code)
	}
	if code, _, _ := do(t, srv, "GET", base, "", token); code != 404 {
		t.Fatalf("after stop: %d", code)
	}
}

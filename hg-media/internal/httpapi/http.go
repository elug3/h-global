// Package httpapi is hg-media's internal HTTP API. Only hg-studio's server
// calls it, with the shared token; staff sessions and roles are checked there.
package httpapi

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/elug3/h-global/hg-media/internal/stream"
)

// Handler serves /v1/streams.
type Handler struct {
	Token   string
	Streams *stream.Manager
}

var (
	showIDPattern  = regexp.MustCompile(`^[0-9a-fA-F-]{36}$`)
	videoIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
)

// Routes returns the API's handler.
func (h *Handler) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.Handle("GET /v1/ingest", h.authOnly(h.ingest))
	mux.Handle("POST /v1/ingest/key", h.authOnly(h.newKey))
	mux.Handle("GET /v1/youtube-key", h.authOnly(h.youtubeKey))
	mux.Handle("PUT /v1/youtube-key", h.authOnly(h.setYouTubeKey))
	mux.Handle("DELETE /v1/youtube-key", h.authOnly(h.deleteYouTubeKey))
	mux.Handle("GET /v1/streams/{show}", h.auth(h.status))
	mux.Handle("PUT /v1/streams/{show}", h.auth(h.start))
	mux.Handle("DELETE /v1/streams/{show}", h.auth(h.stop))
	mux.Handle("GET /v1/streams/{show}/frames", h.auth(h.frames))
	mux.Handle("GET /v1/streams/{show}/frames/{seq}", h.auth(h.frame))
	mux.Handle("GET /v1/streams/{show}/preview", h.auth(h.preview))
	return mux
}

// apiError is written as {"error": code, "message": ...}, like hg-server, so
// hg-studio shows the same Korean messages for both.
type apiError struct {
	status  int
	code    string
	message string
}

func (e apiError) Error() string { return e.message }

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, err error) {
	var e apiError
	switch {
	case errors.As(err, &e):
	case errors.Is(err, stream.ErrNotFound):
		e = apiError{http.StatusNotFound, "stream_not_found", err.Error()}
	case errors.Is(err, stream.ErrUnsupportedSource):
		e = apiError{http.StatusUnprocessableEntity, "unsupported_source", "source must be youtube or prism"}
	case errors.Is(err, stream.ErrBadYouTubeKey):
		e = apiError{http.StatusUnprocessableEntity, "invalid_youtube_key", err.Error()}
	default:
		slog.Error("request failed", "err", err)
		e = apiError{http.StatusInternalServerError, "internal", "internal error"}
	}
	writeJSON(w, e.status, map[string]string{"error": e.code, "message": e.message})
}

// authOnly checks the token.
func (h *Handler) authOnly(fn func(http.ResponseWriter, *http.Request) error) http.Handler {
	want := []byte("Bearer " + h.Token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), want) != 1 {
			writeError(w, apiError{http.StatusUnauthorized, "unauthorized", "missing or wrong token"})
			return
		}
		if err := fn(w, r); err != nil {
			writeError(w, err)
		}
	})
}

// auth checks the token and the show id in the path.
func (h *Handler) auth(fn func(http.ResponseWriter, *http.Request) error) http.Handler {
	return h.authOnly(func(w http.ResponseWriter, r *http.Request) error {
		if !showIDPattern.MatchString(r.PathValue("show")) {
			return apiError{http.StatusBadRequest, "invalid_show", "show must be a UUID"}
		}
		return fn(w, r)
	})
}

func (h *Handler) status(w http.ResponseWriter, r *http.Request) error {
	s, err := h.Streams.Get(r.PathValue("show"))
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, s.Status())
	return nil
}

type startInput struct {
	Source         string `json:"source"`
	YouTubeVideoID string `json:"youtube_video_id"`
}

func (h *Handler) start(w http.ResponseWriter, r *http.Request) error {
	var in startInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in); err != nil {
		return apiError{http.StatusBadRequest, "invalid_body", "the body must be JSON"}
	}
	switch in.Source {
	case stream.SourceYouTube:
		if !videoIDPattern.MatchString(in.YouTubeVideoID) {
			return apiError{http.StatusUnprocessableEntity, "no_youtube_link", "youtube_video_id must be a YouTube video id"}
		}
	case stream.SourcePrism:
		in.YouTubeVideoID = ""
	default:
		return stream.ErrUnsupportedSource
	}
	s, err := h.Streams.Start(r.PathValue("show"), stream.Options{
		Source: in.Source, VideoID: in.YouTubeVideoID})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, s.Status())
	return nil
}

// ingest is PRISM's RTMP address, whether a stream key exists (never the
// key) and whether PRISM is sending.
func (h *Handler) ingest(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, http.StatusOK, h.Streams.Ingest())
	return nil
}

// newKey replaces the stream key and returns it: the only time it is shown.
func (h *Handler) newKey(w http.ResponseWriter, r *http.Request) error {
	k, err := h.Streams.NewKey()
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, k)
	return nil
}

// youtubeKey says whether the channel's YouTube stream key is saved, with its
// last four characters; never the key.
func (h *Handler) youtubeKey(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, http.StatusOK, h.Streams.YouTubeKey())
	return nil
}

// setYouTubeKey saves {"stream_key": …}, replacing the old one.
func (h *Handler) setYouTubeKey(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		StreamKey string `json:"stream_key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in); err != nil {
		return apiError{http.StatusBadRequest, "invalid_body", "the body must be JSON"}
	}
	if strings.TrimSpace(in.StreamKey) == "" {
		return apiError{http.StatusUnprocessableEntity, "invalid_youtube_key", "stream_key is required"}
	}
	if err := h.Streams.SetYouTubeKey(in.StreamKey); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, h.Streams.YouTubeKey())
	return nil
}

// deleteYouTubeKey removes the key: PRISM's broadcast stops going to YouTube.
func (h *Handler) deleteYouTubeKey(w http.ResponseWriter, r *http.Request) error {
	if err := h.Streams.SetYouTubeKey(""); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *Handler) stop(w http.ResponseWriter, r *http.Request) error {
	if err := h.Streams.Stop(r.PathValue("show")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// FrameInfo describes a buffered frame.
type FrameInfo struct {
	Seq       int64     `json:"seq"`
	At        time.Time `json:"at"`
	OffsetSec *int      `json:"offset_sec"`
}

func (h *Handler) frames(w http.ResponseWriter, r *http.Request) error {
	s, err := h.Streams.Get(r.PathValue("show"))
	if err != nil {
		return err
	}
	q := r.URL.Query()
	after, _ := strconv.ParseInt(q.Get("after_seq"), 10, 64)
	limit := 20
	if v := q.Get("limit"); v != "" {
		if limit, err = strconv.Atoi(v); err != nil || limit < 1 || limit > 1000 {
			return apiError{http.StatusBadRequest, "invalid_limit", "limit must be 1 to 1000"}
		}
	}
	out := []FrameInfo{}
	for _, f := range s.Buffer.After(after, limit) {
		out = append(out, FrameInfo{Seq: f.Seq, At: f.At, OffsetSec: f.OffsetSec})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
	return nil
}

func (h *Handler) frame(w http.ResponseWriter, r *http.Request) error {
	s, err := h.Streams.Get(r.PathValue("show"))
	if err != nil {
		return err
	}
	seq, err := strconv.ParseInt(r.PathValue("seq"), 10, 64)
	if err != nil {
		return apiError{http.StatusBadRequest, "invalid_seq", "seq must be a number"}
	}
	f, ok := s.Buffer.Get(seq)
	if !ok {
		return apiError{http.StatusNotFound, "frame_not_found", "the frame is no longer buffered"}
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=300")
	if f.OffsetSec != nil {
		w.Header().Set("X-Offset-Sec", strconv.Itoa(*f.OffsetSec))
	}
	_, err = w.Write(f.JPEG)
	return err
}

// preview streams new frames as multipart/x-mixed-replace (MJPEG), which an
// <img> element shows as moving video.
func (h *Handler) preview(w http.ResponseWriter, r *http.Request) error {
	s, err := h.Streams.Get(r.PathValue("show"))
	if err != nil {
		return err
	}
	frames, cancel := s.Buffer.Subscribe()
	defer cancel()
	mw := multipart.NewWriter(w)
	w.Header().Set("Content-Type", "multipart/x-mixed-replace; boundary="+mw.Boundary())
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	flusher, _ := w.(http.Flusher)
	send := func(f stream.Frame) error {
		part, err := mw.CreatePart(textproto.MIMEHeader{
			"Content-Type":   {"image/jpeg"},
			"Content-Length": {strconv.Itoa(len(f.JPEG))},
		})
		if err != nil {
			return err
		}
		if _, err := part.Write(f.JPEG); err != nil {
			return err
		}
		if flusher != nil {
			flusher.Flush()
		}
		return nil
	}
	if f, ok := s.Buffer.Latest(); ok {
		if err := send(f); err != nil {
			return nil
		}
	}
	// Watching the preview counts as use, so the idle timer never stops a
	// stream someone is looking at.
	keep := time.NewTicker(time.Minute)
	defer keep.Stop()
	for {
		select {
		case <-r.Context().Done():
			return nil
		case <-keep.C:
			_, _ = h.Streams.Get(s.ShowID)
		case f := <-frames:
			if err := send(f); err != nil {
				return nil
			}
		}
	}
}

package video

import (
	"io"
	"net/http"
	"strconv"

	"github.com/elug3/h-global/hg-server/internal/platform/apperr"
	"github.com/elug3/h-global/hg-server/internal/platform/auth"
	"github.com/elug3/h-global/hg-server/internal/platform/httpx"
)

// Handler serves the video source's Studio routes.
type Handler struct {
	Svc *Service
}

// RegisterStudio mounts routes under /studio-api.
func (h *Handler) RegisterStudio(rt *httpx.Router) {
	cs := rt.With(auth.RequireStaff(auth.RoleCS))
	cs.Handle("GET", "/shows/{id}/video", h.get)
	cs.Handle("POST", "/shows/{id}/video", h.startYouTube)
	cs.Handle("POST", "/shows/{id}/video/upload", h.upload)
	cs.Handle("DELETE", "/shows/{id}/video", h.delete)
	cs.Handle("GET", "/shows/{id}/video/frames/{sec}", h.frame)
	cs.Handle("POST", "/shows/{id}/captures/video", h.capture)
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	v, err := h.Svc.Get(r.Context(), id)
	if err != nil {
		return err
	}
	return httpx.JSON(w, http.StatusOK, map[string]any{"video": v})
}

func (h *Handler) startYouTube(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	v, err := h.Svc.StartYouTube(r.Context(), id, auth.MustPrincipal(r.Context()).ID)
	if err != nil {
		return err
	}
	return httpx.JSON(w, http.StatusAccepted, v)
}

// upload streams form field "file" into storage without holding it in memory.
func (h *Handler) upload(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	r.Body = http.MaxBytesReader(w, r.Body, h.Svc.Config.MaxUploadBytes+1<<20)
	mr, err := r.MultipartReader()
	if err != nil {
		return apperr.Invalid("invalid_upload", "expected multipart/form-data")
	}
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			return apperr.Invalid("invalid_upload", "form field \"file\" is missing")
		}
		if err != nil {
			return apperr.Invalid("invalid_upload", "could not read upload")
		}
		if part.FormName() != "file" {
			continue
		}
		v, err := h.Svc.StartUpload(r.Context(), id, auth.MustPrincipal(r.Context()).ID, part)
		if err != nil {
			return err
		}
		return httpx.JSON(w, http.StatusAccepted, v)
	}
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	if err := h.Svc.Delete(r.Context(), id); err != nil {
		return err
	}
	return httpx.NoContent(w)
}

func (h *Handler) frame(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	sec, err := strconv.Atoi(r.PathValue("sec"))
	if err != nil {
		return apperr.NotFound("frame")
	}
	f, err := h.Svc.Frame(r.Context(), id, sec)
	if err != nil {
		return err
	}
	defer f.Close()
	w.Header().Set("Content-Type", "image/jpeg")
	// The URL carries ?v=<version>; a version's frames never change.
	w.Header().Set("Cache-Control", "private, max-age=86400")
	_, err = io.Copy(w, f)
	return err
}

func (h *Handler) capture(w http.ResponseWriter, r *http.Request) error {
	id, err := httpx.PathID(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Sec *int `json:"sec"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if in.Sec == nil {
		return apperr.Invalid("sec_required", "send sec, the second of the recording")
	}
	c, err := h.Svc.Capture(r.Context(), id, auth.MustPrincipal(r.Context()).ID, *in.Sec)
	if err != nil {
		return err
	}
	return httpx.JSON(w, http.StatusCreated, c)
}

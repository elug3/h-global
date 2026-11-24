// hg-media takes the show's live stream and keeps its recent frames for
// H-Global Studio (plan 5.5, D12). It is separate from hg-server: the shop
// never waits on video, and a stream survives Studio's redeploys.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/elug3/h-global/hg-media/internal/httpapi"
	"github.com/elug3/h-global/hg-media/internal/stream"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		slog.Error("invalid setting, using the default", "key", key, "value", v, "default", def)
		return def
	}
	return n
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	token := os.Getenv("HG_MEDIA_TOKEN")
	if len(token) < 16 {
		slog.Error("HG_MEDIA_TOKEN must be set to at least 16 characters")
		os.Exit(1)
	}
	addr := env("HG_MEDIA_ADDR", ":8090")
	// The RTMP stream key's hash; the key is shown once, when made in Studio.
	keys, err := stream.LoadKeyStore(env("HG_MEDIA_KEY_FILE", "data/rtmp-key.json"))
	if err != nil {
		slog.Error("stream key", "err", err)
		os.Exit(1)
	}
	// The channel's YouTube stream key, entered in Studio.
	youtubeKeys, err := stream.LoadYouTubeKeyStore(env("HG_MEDIA_YOUTUBE_KEY_FILE", "data/youtube-key.json"))
	if err != nil {
		slog.Error("youtube stream key", "err", err)
		os.Exit(1)
	}
	streams := stream.NewManager(stream.Config{
		FFmpeg:   env("HG_MEDIA_FFMPEG", "ffmpeg"),
		YTDLP:    env("HG_MEDIA_YTDLP", "yt-dlp"),
		Cookies:  os.Getenv("HG_MEDIA_YTDLP_COOKIES"),
		FPS:      envInt("HG_MEDIA_FPS", 8),
		Window:   time.Duration(envInt("HG_MEDIA_BUFFER_SEC", 60)) * time.Second,
		Idle:     time.Duration(envInt("HG_MEDIA_IDLE_MIN", 10)) * time.Minute,
		Retry:    2 * time.Second,
		MaxRetry: 30 * time.Second,

		RTMPListen:  env("HG_MEDIA_RTMP_LISTEN", "0.0.0.0:1935"),
		RTMPPublic:  env("HG_MEDIA_RTMP_PUBLIC", "localhost:1935"),
		Keys:        keys,
		YouTubeURL:  env("HG_MEDIA_YOUTUBE_URL", "rtmps://a.rtmp.youtube.com/live2"),
		YouTubeKeys: youtubeKeys,
	})

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	done := make(chan struct{})
	go func() { defer close(done); streams.Run(ctx) }()

	srv := &http.Server{
		Addr:              addr,
		Handler:           (&httpapi.Handler{Token: token, Streams: streams}).Routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shut, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shut)
	}()
	slog.Info("hg-media listening", "addr", addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		slog.Error("server", "err", err)
		os.Exit(1)
	}
	<-done
}

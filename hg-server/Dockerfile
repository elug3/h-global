# hg-server image. The broadcast relay and the video source run ffmpeg, so the
# runtime is Debian slim with ffmpeg rather than a distroless base. The video
# source downloads recordings with yt-dlp, which needs deno for YouTube.
FROM golang:1.24 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/hg-server ./cmd/hg-server

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home /data hg \
 && mkdir -p /data && chown hg /data
ARG YTDLP_VERSION=2026.10.26
ADD https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp_linux /usr/local/bin/yt-dlp
COPY --from=denoland/deno:bin-2.5.6 /deno /usr/local/bin/deno
RUN chmod 755 /usr/local/bin/yt-dlp /usr/local/bin/deno
COPY --from=build /out/hg-server /usr/local/bin/hg-server
ENV HG_HTTP_ADDR=:8080 HG_STORAGE_DIR=/data HG_VIDEO_WORK_DIR=/data/video-work
VOLUME /data
EXPOSE 8080 9000/udp
USER hg
ENTRYPOINT ["hg-server"]

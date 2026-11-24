# hg-media image: ffmpeg decodes the stream, yt-dlp (with deno for YouTube's
# player code) finds a YouTube live's playlist. Debian slim, like hg-server.
FROM golang:1.24 AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/hg-media ./cmd/hg-media

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --no-create-home hg \
 && mkdir /data && chown hg /data
ARG YTDLP_VERSION=2026.10.26
ADD https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp_linux /usr/local/bin/yt-dlp
COPY --from=denoland/deno:bin-2.5.6 /deno /usr/local/bin/deno
RUN chmod 755 /usr/local/bin/yt-dlp /usr/local/bin/deno
COPY --from=build /out/hg-media /usr/local/bin/hg-media
ENV HG_MEDIA_ADDR=:8090 HG_MEDIA_KEY_FILE=/data/rtmp-key.json HG_MEDIA_YOUTUBE_KEY_FILE=/data/youtube-key.json
# The RTMP stream key's hash and the YouTube stream key; keep them on a volume
# so they survive updates.
VOLUME /data
EXPOSE 8090 1935
USER hg
ENTRYPOINT ["hg-media"]

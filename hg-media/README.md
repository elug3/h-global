# hg-media

The live stream service (plan [5.5](../docs/plan/backend-plan.md), D9, D12). It takes the show's
live stream (PRISM over RTMP, or a pull of the YouTube live), keeps the last minute of frames,
serves the preview and the frames that H-Global Studio's live console captures from, and copies
PRISM's broadcast on to YouTube. It is separate from hg-server: the shop never waits on
video, hg-server does not know whether a stream is running, and a stream survives Studio's
redeploys.

## What is built

| Input | How | Status |
|---|---|---|
| **YouTube** | `yt-dlp -J` finds the live video's HLS playlist (best video track, up to 1920 px on the long side, so a portrait phone broadcast stays sharp); ffmpeg reads it from the newest segment and decodes 8 JPEG frames a second into the ring buffer. When ffmpeg stops (the playlist address expires after a few hours, or the network drops) hg-media resolves again and reconnects, waiting 2 s and doubling up to 30 s. When yt-dlp says the video is no longer live, the stream is `ended`; its frames stay until it is stopped. | Built |
| **PRISM** | PRISM sends RTMP to `rtmp://<HG_MEDIA_RTMP_PUBLIC>/live/<key>`. One ffmpeg listens on `HG_MEDIA_RTMP_LISTEN` from hg-media's start to its shutdown, whether or not a show is live, so the broadcaster only starts PRISM. It decodes 8 frames a second to stdout and writes the unchanged stream as MPEG-TS to a second pipe (fd 3). Frames go to the show that chose PRISM; with none, they are dropped. After PRISM disconnects it listens again at once. | Built |
| **Copy to YouTube** | Whenever PRISM is connected with the right key, a second ffmpeg reads that MPEG-TS from stdin and sends it, unchanged, to `HG_MEDIA_YOUTUBE_URL/<YouTube stream key>`: a broadcast that comes in through PRISM always goes out to YouTube, with no show, console or switch involved. It starts afresh on each PRISM connection, stops when PRISM leaves, restarts on its own (1 s, doubling to 15 s), and drops data rather than slow the frames when YouTube is slow. The YouTube stream key is saved once in Studio's 방송 준비 (`PUT /v1/youtube-key`); without it PRISM's video is not sent, and Studio warns. | Built |

**The stream key.** One key for every show, 32 random hex characters, made in Studio's 방송 준비
(`POST /v1/ingest/key`) and shown that once: hg-media keeps only its SHA-256, in
`HG_MEDIA_KEY_FILE`. The broadcaster enters it in PRISM once. A lost or leaked key is replaced by
making a new one, which stops the old one at once and drops a sender still using it. Until a key
is made, every sender is refused. ffmpeg cannot check a hash, so it listens for a random name no
sender knows: its RTMP listener then *logs* every sender's key ("Unexpected stream KEY, expecting
…") and accepts the sender anyway. hg-media reads ffmpeg's log before anything else, checks that
key against the hash, and reads no frame and no video until it passes; otherwise it stops ffmpeg.
ffmpeg writes the line before its first frame, so the wait cannot get stuck, and a wrong sender's
picture never reaches the buffer or YouTube. The key is left out of the log hg-media keeps.

**Delay.** From PRISM's RTMP to a frame in the buffer takes under a second. ffmpeg probes the
input with `-probesize 32`: with its default 5 MB probe, a stream with audio stayed about 2 s
behind for the whole connection. PRISM's own encoding and the network add to that.

**Idle cost.** Waiting for PRISM is one sleeping ffmpeg: about 47 MB of memory, no measurable CPU
(1 tick in 30 s) and no traffic. While PRISM sends, it decodes 8 frames a second whether or not a
show takes them.

**One stream at a time.** Starting a stream for a show stops any other; a new input for the same
show keeps the frames already buffered. A stream nobody has asked about for 10 minutes is stopped
(the console asks every 2 seconds, and an open preview counts), unless frames are still arriving:
it may be carrying the broadcast to YouTube.

**Stalls.** A YouTube pull with no frame for 30 seconds, or a PRISM connection with none for a
minute, is dropped and reconnected.

**Place in the broadcast.** For each frame hg-media estimates its second in the YouTube replay.
YouTube pull: the playlist's `EXT-X-PROGRAM-DATE-TIME` gives how far the frames are behind the
camera (`delay_sec`, usually 5–20 s), and yt-dlp gives the broadcast's start. PRISM: seconds since
the first frame received for the show. Studio sends that second with the capture
as `offset_sec`, so the replay link lands within a few seconds.

## API

Internal only. Every route except `/healthz` needs `Authorization: Bearer $HG_MEDIA_TOKEN`; only
hg-studio's server calls it, after checking the staff session and the CS role with hg-server.
Errors are `{"error": code, "message": ...}`, like hg-server.

| Route | Does |
|---|---|
| `GET /healthz` | `{"status":"ok"}` |
| `GET /v1/streams/{show}` | Status: `source`, `youtube_video_id`, `state` (`starting`, `receiving`, `retrying`, `waiting`, `ended`), `receiving`, `last_frame_at`, `frames_buffered`, `delay_sec`, `restarts`, `last_error`, and for PRISM `youtube_copy` (`configured`: a YouTube key is saved, `enabled`: PRISM is connected, `running`, `restarts`, `dropped_chunks`, `last_error`). 404 `stream_not_found` when none runs for the show. |
| `PUT /v1/streams/{show}` | `{"source":"youtube","youtube_video_id":"…"}` or `{"source":"prism"}` starts or switches the input. The same input again keeps the running stream. Neither touches PRISM's connection or its copy to YouTube. |
| `GET /v1/ingest` | `{server, has_key, key_created_at, youtube_key_set, connected}`: PRISM's custom RTMP destination (the same for every show), whether a stream key was made (never the key) and whether PRISM is sending now. |
| `GET /v1/youtube-key`, `PUT` `{stream_key}`, `DELETE` | The channel's YouTube stream key for the copy: `{set, hint, saved_at}` with only its last four characters (`…qrst`), never the key. PUT saves (422 `invalid_youtube_key` unless 8–128 of `A-Z a-z 0-9 - _`) and restarts a running copy with it; DELETE stops the copy. |
| `POST /v1/ingest/key` | 201 `{server, stream_key, url, created_at}`: a new stream key, replacing the old one. The only time the key is shown. |
| `DELETE /v1/streams/{show}` | Stops the stream and drops its frames. |
| `GET /v1/streams/{show}/frames?limit=&after_seq=` | `{"items":[{seq, at, offset_sec}]}`, newest last. |
| `GET /v1/streams/{show}/frames/{seq}` | The JPEG. 404 `frame_not_found` once it left the buffer. |
| `GET /v1/streams/{show}/preview` | MJPEG (`multipart/x-mixed-replace`) for an `<img>`. |

hg-studio exposes the same under `/media-api/shows/{id}` to the browser (`src/routes/media-api.ts`).
Its `PUT` takes `{"source":"youtube"}` (the video id comes from the live show in hg-server) or
`{"source":"prism"}`. `/media-api/ingest` and `/media-api/youtube-key` need the manager role.

## Run it

With Docker (from the repository root): `docker compose -f deploy/compose.dev.yaml up --build`
starts it on http://localhost:8090 with the token `dev-only-media-token-change-me`, and RTMP on
localhost:1935. Once a YouTube stream key is saved in 방송 준비, a test broadcast goes to the real channel; set `HG_MEDIA_YOUTUBE_URL` to a test RTMP server to avoid that.

To try the PRISM input without PRISM, open a live show's console (it picks PRISM by itself) and
send a test broadcast with a key made in 방송 준비:

```bash
ffmpeg -re -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i sine -t 60 \
  -c:v libx264 -preset veryfast -g 30 -c:a aac -f flv rtmp://localhost:1935/live/<key>
```

Without Docker it needs Go 1.24+, ffmpeg, yt-dlp and deno (yt-dlp runs YouTube's player code with
it):

```bash
cd hg-media
HG_MEDIA_TOKEN=dev-only-media-token-change-me go run ./cmd/hg-media
```

Then run Studio with the same token (see [hg-studio/README.md](../hg-studio/README.md)).

| Variable | Default | Meaning |
|---|---|---|
| `HG_MEDIA_TOKEN` | (required, 16+ characters) | Shared with hg-studio |
| `HG_MEDIA_ADDR` | `:8090` | Listen address |
| `HG_MEDIA_FFMPEG`, `HG_MEDIA_YTDLP` | `ffmpeg`, `yt-dlp` | Binaries |
| `HG_MEDIA_YTDLP_COOKIES` | | cookies.txt for when YouTube asks the server to sign in |
| `HG_MEDIA_FPS` | `8` | Frames a second into the buffer and the preview |
| `HG_MEDIA_BUFFER_SEC` | `60` | Seconds of frames kept |
| `HG_MEDIA_IDLE_MIN` | `10` | Minutes without a request before a stream that receives nothing is stopped |
| `HG_MEDIA_RTMP_LISTEN` | `0.0.0.0:1935` | Where ffmpeg listens for PRISM |
| `HG_MEDIA_RTMP_PUBLIC` | `localhost:1935` | The host:port PRISM sends to, shown in 방송 준비 |
| `HG_MEDIA_KEY_FILE` | `data/rtmp-key.json` (`/data/rtmp-key.json` in the image) | The stream key's SHA-256 and when it was made |
| `HG_MEDIA_YOUTUBE_URL` | `rtmps://a.rtmp.youtube.com/live2` | YouTube's ingest for the copy |
| `HG_MEDIA_YOUTUBE_KEY_FILE` | `data/youtube-key.json` (`/data/youtube-key.json` in the image) | The YouTube stream key saved in Studio (mode 0600) |

## Tests

`go test ./...` covers the JPEG splitter, the ring buffer, the playlist's program dates, the yt-dlp
and ffmpeg arguments, the stream's lifecycle (start, retry, switch keeping frames, end, stop, idle),
the stall watchdog, the RTMP keys and the log check with fake inputs, and the HTTP API.
`TestPrismWithFFmpeg` also runs real ffmpeg (skipped with `-short` or without ffmpeg's RTMP): a
sender with a wrong key gives no frames and nothing reaches a fake YouTube; the right key gives
frames and the copy arrives at the fake YouTube.

## Layout

```
cmd/hg-media/main.go       configuration, HTTP server, shutdown
internal/stream/           Manager (one stream), Stream (retry loop, status), YouTube input,
                           Prism input (RTMP, key check), Pusher (copy to YouTube), watchdog,
                           ring buffer and JPEG splitter
internal/httpapi/          /v1/streams routes and the token check
```

## yt-dlp

The same caveats as hg-server's video source apply: YouTube's terms allow downloading only through
its own features, YouTube may block server addresses or ask for sign-in (`HG_MEDIA_YTDLP_COOKIES`),
and a YouTube change can need a newer yt-dlp (`YTDLP_VERSION` in the `Dockerfile`).

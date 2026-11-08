import { useEffect, useRef, useState } from "react";
import { ApiError, api, call, errorText, upload, type Capture, type ShowVideo } from "../../api/client";
import { t } from "../../i18n/ko";
import { clock } from "../../lib/format";
import { useInterval } from "../../lib/hooks";
import { Icon } from "../Icon";
import { ErrorBanner } from "../ui";

// The parts of the YouTube IFrame Player API used here.
type Player = {
  getCurrentTime(): number;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  pauseVideo(): void;
  destroy(): void;
};
type YouTubeAPI = {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId: string;
      playerVars?: Record<string, number>;
      events?: { onReady?: () => void; onStateChange?: (e: { data: number }) => void };
    },
  ) => Player;
};
declare global {
  interface Window {
    YT?: YouTubeAPI;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PAUSED = 2;
let apiLoad: Promise<YouTubeAPI> | undefined;

function loadYouTube(): Promise<YouTubeAPI> {
  apiLoad ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => {
      apiLoad = undefined;
      reject(new Error(t.listAfter.playerFailed));
    };
    document.head.appendChild(s);
  });
  return apiLoad;
}

/** "1:02:03", "12:34" or "754" → seconds; undefined if empty or not a time. */
export function parseTime(v: string): number | undefined {
  const parts = v.trim().split(":");
  if (!v.trim() || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return undefined;
  return parts.reduce((sec, p) => sec * 60 + Number(p), 0);
}

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** Uploads with progress (fetch cannot report upload progress). */
function uploadWithProgress<T>(url: string, file: File, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file, file.name);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.floor((e.loaded * 100) / e.total));
    xhr.onerror = () => reject(new ApiError("network", 0, t.errors.network));
    xhr.onload = () => {
      let body: { error?: string; message?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else reject(new ApiError(body.error ?? "generic", xhr.status, body.message));
    };
    xhr.send(form);
  });
}

/**
 * The video column after the stream (plan 5.8). The show's YouTube video plays
 * here. With the recording's frames (the video source: downloaded from
 * YouTube or uploaded), Space captures the frame at the player's time.
 * Without them, staff paste a screenshot and the player's time goes with it.
 */
export function VideoPanel({
  showId,
  videoId,
  canUse,
  captures,
  selected,
  onCapture,
  onSelect,
}: {
  showId: string;
  videoId: string | null;
  canUse: boolean;
  captures: Capture[];
  selected?: string;
  onCapture: (c: Capture) => void;
  onSelect: (c: Capture) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);
  const [ready, setReady] = useState(false);
  const [time, setTime] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [video, setVideo] = useState<ShowVideo | null>();
  const [uploadPct, setUploadPct] = useState<number>();

  const frames = video?.status === "ready" ? video : undefined;
  const working = video?.status === "queued" || video?.status === "processing";
  const typed = parseTime(time);
  const sec = frames && typed !== undefined ? Math.min(typed, frames.frame_count - 1) : undefined;
  const frameURL = (s: number) => `/studio-api/shows/${showId}/video/frames/${s}?v=${frames?.version}`;

  useEffect(() => {
    if (!videoId || !host.current) return;
    let gone = false;
    const el = document.createElement("div");
    host.current.replaceChildren(el);
    loadYouTube()
      .then((YT) => {
        if (gone) return;
        player.current = new YT.Player(el, {
          videoId,
          playerVars: { rel: 0, playsinline: 1 },
          events: {
            onReady: () => setReady(true),
            // Pausing in the player gives the keyboard back to the page, so
            // Space and Ctrl+V reach it.
            onStateChange: (e) => {
              if (e.data === PAUSED && document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur();
            },
          },
        });
      })
      .catch((e) => setError(errorText(e)));
    return () => {
      gone = true;
      player.current?.destroy();
      player.current = undefined;
      setReady(false);
    };
  }, [videoId]);

  async function loadVideo() {
    try {
      const res = await call(api.GET("/studio-api/shows/{id}/video", { params: { path: { id: showId } } }));
      setVideo(res.video);
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    void loadVideo();
  }, [showId]); // eslint-disable-line react-hooks/exhaustive-deps
  useInterval(() => {
    if (working) void loadVideo();
  }, 2000);

  // The time field follows the player unless staff are typing in it.
  useInterval(() => {
    if (ready && !editing && player.current) setTime(clock(player.current.getCurrentTime()));
  }, 500);

  function seek(by: number) {
    const p = player.current;
    if (p && ready) {
      p.pauseVideo();
      p.seekTo(Math.max(0, p.getCurrentTime() + by), true);
      return;
    }
    const max = frames ? frames.frame_count - 1 : Infinity;
    setTime(clock(Math.min(max, Math.max(0, (typed ?? 0) + by))));
  }

  /** The second of the recording now: the player's, else the typed one. */
  function current(): number | undefined {
    return ready && !editing && player.current ? Math.floor(player.current.getCurrentTime()) : typed;
  }

  async function run(fn: () => Promise<Capture>) {
    setBusy(true);
    setError(undefined);
    try {
      onCapture(await fn());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function captureFrame(at = current()) {
    if (!frames || at === undefined || busy) return;
    player.current?.pauseVideo();
    const s = Math.min(Math.max(0, at), frames.frame_count - 1);
    void run(() =>
      call(api.POST("/studio-api/shows/{id}/captures/video", { params: { path: { id: showId } }, body: { sec: s } })),
    );
  }

  function uploadImage(file: Blob) {
    const at = current();
    const url = `/studio-api/shows/${showId}/captures` + (at !== undefined ? `?offset_sec=${at}` : "");
    void run(() => upload<Capture>(url, file));
  }

  async function startYouTube() {
    setError(undefined);
    try {
      setVideo(await call(api.POST("/studio-api/shows/{id}/video", { params: { path: { id: showId } } })));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function uploadRecording(file: File) {
    setError(undefined);
    setUploadPct(0);
    try {
      setVideo(await uploadWithProgress<ShowVideo>(`/studio-api/shows/${showId}/video/upload`, file, setUploadPct));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setUploadPct(undefined);
    }
  }

  async function removeFrames() {
    if (!confirm(t.listAfter.framesDeleteConfirm)) return;
    try {
      await call(api.DELETE("/studio-api/shows/{id}/video", { params: { path: { id: showId } } }));
      setVideo(null);
    } catch (e) {
      setError(errorText(e));
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && frames && canUse && !isTyping(e.target)) {
        e.preventDefault();
        captureFrame();
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || !canUse) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        uploadImage(file);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  });

  const recordingInput = (
    <label className={"btn btn-secondary btn-sm" + (uploadPct !== undefined ? " disabled" : "")}>
      <Icon name="upload" size={16} />
      {t.listAfter.uploadRecording}
      <input
        type="file"
        accept="video/mp4,video/quicktime,video/webm"
        hidden
        disabled={uploadPct !== undefined}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void uploadRecording(f);
          e.target.value = "";
        }}
      />
    </label>
  );

  return (
    <section className="col-stream" aria-label={t.listAfter.video}>
      <h2 className="col-title">{t.listAfter.video}</h2>
      <div className="preview">
        {videoId ? (
          <div ref={host} className="player" />
        ) : frames && sec !== undefined ? (
          <img src={frameURL(sec)} alt={t.listAfter.video} />
        ) : (
          <div className="preview-empty">
            <Icon name="radio" size={32} />
            <p>{frames ? t.listAfter.typeTime : t.listAfter.noVideo}</p>
          </div>
        )}
      </div>
      <div className="row seek">
        {[-5, -1, 1, 5].map((by) => (
          <button key={by} className="btn btn-secondary btn-sm grow" disabled={!ready && !frames} onClick={() => seek(by)}>
            {t.listAfter.seek(by)}
          </button>
        ))}
      </div>
      <label className="field">
        <span>{t.listAfter.time}</span>
        <input
          className="mono"
          value={time}
          placeholder="00:12:34"
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(e) => setTime(e.target.value)}
          aria-invalid={time !== "" && typed === undefined}
        />
      </label>

      {frames ? (
        <>
          <button
            className="btn btn-primary btn-big btn-full"
            disabled={!canUse || busy || sec === undefined}
            onClick={() => captureFrame()}
          >
            <Icon name="camera" size={22} />
            {t.listAfter.captureFrame}
            <kbd>{t.console.captureKey}</kbd>
          </button>
          {sec !== undefined && (
            <div className="frames" aria-label={t.listAfter.nearby}>
              {[-2, -1, 1, 2]
                .map((d) => sec + d)
                .filter((s) => s >= 0 && s < frames.frame_count)
                .map((s) => (
                  <button key={s} className="frame" disabled={!canUse || busy} onClick={() => captureFrame(s)}>
                    <img src={frameURL(s)} alt="" loading="lazy" />
                    <span>{clock(s).replace(/^00:/, "")}</span>
                  </button>
                ))}
            </div>
          )}
        </>
      ) : (
        <>
          <p className="muted small">{videoId ? t.listAfter.timeHint : t.listAfter.timeHintNoVideo}</p>
          <ol className="steps-hint muted small">
            {t.listAfter.how.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </>
      )}
      <div className="row">
        <span className="muted small grow">
          {frames ? t.listAfter.orPaste : t.console.paste} <kbd className="kbd-light">{t.console.pasteKey}</kbd>
        </span>
        <label className={"btn btn-secondary btn-sm" + (busy || !canUse ? " disabled" : "")}>
          <Icon name="upload" size={16} />
          {t.console.upload}
          <input
            type="file"
            accept="image/jpeg,image/png"
            hidden
            disabled={busy || !canUse}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadImage(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <ErrorBanner text={error} />

      {canUse && video !== undefined && (
        <div className="card video-source">
          <div className="row">
            <b className="grow">{t.listAfter.frames}</b>
            {frames && (
              <button className="link small" onClick={() => void removeFrames()}>
                {t.listAfter.framesDelete}
              </button>
            )}
          </div>
          {uploadPct !== undefined ? (
            <Meter label={t.listAfter.uploading} pct={uploadPct} />
          ) : working ? (
            <Meter
              label={video.stage === "extracting" ? t.listAfter.extracting : video.source === "youtube" ? t.listAfter.downloading : t.listAfter.queued}
              pct={video.progress_pct}
            />
          ) : frames ? (
            <p className="muted small">
              {t.listAfter.framesReady(frames.frame_count, clock(frames.duration_sec ?? frames.frame_count))}
            </p>
          ) : (
            <>
              {video?.status === "failed" && <p className="error small">{t.listAfter.failed(video.error)}</p>}
              <p className="muted small">{t.listAfter.framesHint}</p>
              <div className="row">
                <button className="btn btn-secondary btn-sm" disabled={!videoId} onClick={() => void startYouTube()}>
                  {t.listAfter.fromYouTube}
                </button>
                {recordingInput}
              </div>
            </>
          )}
        </div>
      )}

      {captures.length > 0 && (
        <>
          <h3 className="col-sub">{t.console.recentCaptures}</h3>
          <div className="captures">
            {captures.map((c) => (
              <button
                key={c.id}
                className={"capture" + (c.id === selected ? " on" : "")}
                onClick={() => onSelect(c)}
                aria-pressed={c.id === selected}
                title={c.broadcast_offset_sec !== null ? clock(c.broadcast_offset_sec) : undefined}
              >
                <img src={c.image_url} alt="" />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Meter({ label, pct }: { label: string; pct: number }) {
  return (
    <div className="meter" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="row">
        <span className="small grow">{label}</span>
        <span className="small mono">{pct}%</span>
      </div>
      <div className="meter-bar">
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

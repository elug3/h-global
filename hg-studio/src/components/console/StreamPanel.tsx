import { useEffect, useState } from "react";
import { api, call, errorText, upload, type Capture, type RelayStatus } from "../../api/client";
import {
  captureMediaFrame,
  mediaFrameURL,
  mediaFrames,
  mediaPreviewURL,
  type MediaFrame,
  type MediaStatus,
} from "../../api/media";
import { t } from "../../i18n/ko";
import { Icon } from "../Icon";
import { ErrorBanner, LivePill } from "../ui";

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** hg-media's inputs, or hg-server's SRT relay when hg-media runs nothing for the show. */
export type StreamSource = "relay" | "prism" | "youtube";

/** A frame to pick from, whichever input it came from. */
type Pick = { seq: number; url: string; offsetSec: number | null; media?: MediaFrame };

// Stepping back shows STEP_COUNT frames about half a second apart. hg-media
// keeps several frames a second, so it fetches more and thins them out.
const STEP_COUNT = 12;
const STEP_FETCH = 80;
const STEP_GAP_MS = 500;

/** Keeps the newest frame and then frames at least STEP_GAP_MS older than the last kept one. */
function spaced(frames: Pick[]): Pick[] {
  const out: Pick[] = [];
  let last = Infinity;
  for (const f of [...frames].reverse()) {
    const at = f.media ? Date.parse(f.media.at) : NaN;
    if (Number.isNaN(at) || last - at >= STEP_GAP_MS) {
      out.unshift(f);
      last = at;
      if (out.length === STEP_COUNT) break;
    }
  }
  return out;
}

/**
 * The stream column: the input switch (PRISM sending RTMP to hg-media, or the
 * YouTube live pulled by hg-media; hg-server's SRT relay when neither is on),
 * the live preview, Capture (Space), stepping
 * back through recent frames, and the paste/upload fallbacks.
 */
export function StreamPanel({
  showId,
  live,
  source,
  relay,
  relayDisabled,
  media,
  mediaError,
  hasYouTube,
  switching,
  onSource,
  captures,
  selected,
  onCapture,
  onSelect,
}: {
  showId: string;
  live: boolean;
  source: StreamSource;
  relay?: RelayStatus;
  relayDisabled: boolean;
  media?: MediaStatus | null;
  mediaError?: string;
  hasYouTube: boolean;
  switching: boolean;
  onSource: (s: "prism" | "youtube") => void;
  captures: Capture[];
  selected?: string;
  onCapture: (c: Capture) => void;
  onSelect: (c: Capture) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [frames, setFrames] = useState<Pick[]>();
  const youtube = source === "youtube";
  const fromMedia = source !== "relay";
  const receiving = fromMedia ? !!media?.receiving : !!relay?.receiving;
  // Frames stay pickable after the sender stops or YouTube's broadcast ends.
  const hasFrames = fromMedia ? (media?.frames_buffered ?? 0) > 0 : receiving;

  // A new input means new frames.
  useEffect(() => setFrames(undefined), [source]);

  async function list(limit: number): Promise<Pick[]> {
    if (fromMedia) {
      return (await mediaFrames(showId, limit)).map((f) => ({
        seq: f.seq,
        url: mediaFrameURL(showId, f.seq),
        offsetSec: f.offset_sec,
        media: f,
      }));
    }
    const res = await call(
      api.GET("/studio-api/shows/{id}/frames", { params: { path: { id: showId }, query: { limit } } }),
    );
    return res.items.map((f) => ({ seq: f.seq, url: f.url, offsetSec: f.offset_sec }));
  }

  async function capturePick(p: Pick) {
    const c = p.media
      ? await captureMediaFrame(showId, p.media)
      : await call(
          api.POST("/studio-api/shows/{id}/captures/relay", { params: { path: { id: showId } }, body: { seq: p.seq } }),
        );
    onCapture(c);
  }

  async function captureNow() {
    if (busy || !live) return;
    setBusy(true);
    setError(undefined);
    try {
      const latest = (await list(1)).at(-1);
      if (!latest) throw new Error(t.errors.no_frames);
      await capturePick(latest);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function showFrames() {
    setError(undefined);
    try {
      setFrames(fromMedia ? spaced(await list(STEP_FETCH)) : await list(STEP_COUNT));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function uploadImage(file: Blob) {
    setBusy(true);
    setError(undefined);
    try {
      onCapture(await upload<Capture>(`/studio-api/shows/${showId}/captures`, file));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // Space captures; Ctrl+V pastes an image, unless the user is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target) && hasFrames) {
        e.preventDefault();
        void captureNow();
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || !live) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        void uploadImage(file);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  });

  let waiting: string;
  if (youtube) {
    waiting =
      media?.state === "ended"
        ? t.console.youtubeEndedHint
        : media?.state === "retrying"
          ? t.console.youtubeRetryHint
          : t.console.youtubeStartingHint;
  } else if (source === "prism") {
    waiting = t.console.prismWaitingHint;
  } else {
    waiting = relayDisabled ? t.setup.relayDisabled : t.console.waitingHint;
  }

  return (
    <section className="col-stream" aria-label={t.console.stream}>
      <div className="col-head">
        <h2 className="col-title">{t.console.stream}</h2>
        <div className="seg" role="group" aria-label={t.console.source}>
          <button
            className={source === "prism" ? "on" : ""}
            aria-pressed={source === "prism"}
            disabled={!live || switching}
            onClick={() => source !== "prism" && onSource("prism")}
            data-testid="source-prism"
          >
            {t.console.sourcePrism}
          </button>
          <button
            className={youtube ? "on" : ""}
            aria-pressed={youtube}
            disabled={!live || switching || !hasYouTube}
            title={hasYouTube ? undefined : t.errors.youtube_url_required}
            onClick={() => !youtube && onSource("youtube")}
          >
            {t.console.sourceYouTube}
          </button>
        </div>
      </div>
      <ErrorBanner text={mediaError} />
      <div className="preview">
        {receiving ? (
          <img
            key={fromMedia ? `${source}-${media?.started_at}` : "relay"}
            src={fromMedia ? mediaPreviewURL(showId) : `/studio-api/shows/${showId}/preview`}
            alt={t.console.stream}
          />
        ) : (
          <div className="preview-empty">
            <Icon name="radio" size={32} />
            <p>{waiting}</p>
          </div>
        )}
        {receiving && (
          <div className="preview-tag">
            <LivePill size="s" />
          </div>
        )}
      </div>
      <button
        className="btn btn-primary btn-big btn-full"
        disabled={!live || !hasFrames || busy}
        onClick={() => void captureNow()}
      >
        <Icon name="camera" size={22} />
        {t.console.capture}
        <kbd>{t.console.captureKey}</kbd>
      </button>
      <div className="row">
        <button className="btn btn-secondary grow" disabled={!live || !hasFrames} onClick={() => void showFrames()}>
          {t.console.stepBack}
        </button>
        <label className={"btn btn-secondary grow" + (!live ? " disabled" : "")}>
          <Icon name="upload" size={18} />
          {t.console.upload}
          <input
            type="file"
            accept="image/jpeg,image/png"
            hidden
            disabled={!live}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadImage(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <p className="muted small">
        {t.console.paste} <kbd className="kbd-light">{t.console.pasteKey}</kbd>
      </p>
      <ErrorBanner text={error} />
      {frames && (
        <div className="frames" aria-label={t.console.stepBack}>
          {frames.map((f) => (
            <button key={f.seq} className="frame" onClick={() => void capturePick(f).catch((e) => setError(errorText(e)))}>
              <img src={f.url} alt="" />
              <span>{f.offsetSec !== null ? `${f.offsetSec}s` : ""}</span>
            </button>
          ))}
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

import { useEffect, useRef, useState } from "react";
import { errorText, upload, type Capture } from "../../api/client";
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

/**
 * The video column after the stream (plan 5.8, manual source): the show's
 * YouTube video, and a screenshot pasted or uploaded while it is paused. The
 * player's time becomes the capture's place in the recording. A browser
 * cannot read frames from YouTube's player, so the screenshot comes from the
 * system's screenshot tool.
 */
export function VideoPanel({
  showId,
  videoId,
  captures,
  selected,
  onCapture,
  onSelect,
}: {
  showId: string;
  videoId: string | null;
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
            // Ctrl+V reaches it.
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

  // The time field follows the player unless staff are typing in it.
  useInterval(() => {
    if (ready && !editing && player.current) setTime(clock(player.current.getCurrentTime()));
  }, 500);

  function seek(by: number) {
    const p = player.current;
    if (!p) return;
    p.pauseVideo();
    p.seekTo(Math.max(0, p.getCurrentTime() + by), true);
  }

  async function uploadImage(file: Blob) {
    const at = ready && !editing && player.current ? Math.floor(player.current.getCurrentTime()) : parseTime(time);
    setBusy(true);
    setError(undefined);
    try {
      const url = `/studio-api/shows/${showId}/captures` + (at !== undefined ? `?offset_sec=${at}` : "");
      onCapture(await upload<Capture>(url, file));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target)) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        void uploadImage(file);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  return (
    <section className="col-stream" aria-label={t.listAfter.video}>
      <h2 className="col-title">{t.listAfter.video}</h2>
      <div className="preview">
        {videoId ? (
          <div ref={host} className="player" />
        ) : (
          <div className="preview-empty">
            <Icon name="radio" size={32} />
            <p>{t.listAfter.noVideo}</p>
          </div>
        )}
      </div>
      {videoId && (
        <div className="row seek">
          {[-5, -1, 1, 5].map((by) => (
            <button key={by} className="btn btn-secondary btn-sm grow" disabled={!ready} onClick={() => seek(by)}>
              {t.listAfter.seek(by)}
            </button>
          ))}
        </div>
      )}
      <label className="field">
        <span>{t.listAfter.time}</span>
        <input
          className="mono"
          value={time}
          placeholder="00:12:34"
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(e) => setTime(e.target.value)}
          aria-invalid={time !== "" && parseTime(time) === undefined}
        />
      </label>
      <p className="muted small">{videoId ? t.listAfter.timeHint : t.listAfter.timeHintNoVideo}</p>
      <ol className="steps-hint muted small">
        {t.listAfter.how.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="row">
        <span className="muted small grow">
          {t.console.paste} <kbd className="kbd-light">{t.console.pasteKey}</kbd>
        </span>
        <label className={"btn btn-secondary" + (busy ? " disabled" : "")}>
          <Icon name="upload" size={18} />
          {t.console.upload}
          <input
            type="file"
            accept="image/jpeg,image/png"
            hidden
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadImage(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <ErrorBanner text={error} />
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

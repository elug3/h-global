import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, api, call, errorText, type Capture, type RelayStatus } from "../api/client";
import { mediaStatus, startPrism, startYouTube, stopMedia, type MediaStatus } from "../api/media";
import { useAuth } from "../auth";
import { PublishedList } from "../components/console/PublishedList";
import { QuickListPanel } from "../components/console/QuickListPanel";
import { StreamPanel, type StreamSource } from "../components/console/StreamPanel";
import { Icon } from "../components/Icon";
import { ErrorBanner, LivePill, StatusTag } from "../components/ui";
import { t } from "../i18n/ko";
import { clock } from "../lib/format";
import { LIVE_EVENTS, useDebounced, useEventStream, useInterval, useLoad, useNow } from "../lib/hooks";

/**
 * The live console (plan 6, screen 2): stream and capture, quick listing,
 * and the published list, side by side so the CS rep never changes pages.
 */
export default function LiveConsole() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const now = useNow();
  const show = useLoad(() => call(api.GET("/studio-api/shows/{id}", { params: { path: { id } } })), [id]);
  const [relay, setRelay] = useState<RelayStatus>();
  const [relayDisabled, setRelayDisabled] = useState(false);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [selected, setSelected] = useState<Capture>();
  const [capturedAt, setCapturedAt] = useState<number>();
  const [actionError, setActionError] = useState<string>();
  // hg-media's stream for this show; null when it runs none (hg-server's SRT relay is shown then).
  const [media, setMedia] = useState<MediaStatus | null>();
  const [mediaError, setMediaError] = useState<string>();
  const [switching, setSwitching] = useState(false);

  const sh = show.data;
  const live = sh?.status === "live";
  const source: StreamSource = media?.source ?? "relay";

  // A live show with no input in hg-media takes PRISM's: the broadcaster only
  // starts PRISM, and nobody has to pick it here. Once per page if it fails.
  const claim = useRef<"idle" | "busy" | "failed">("idle");
  function claimPrism() {
    if (claim.current !== "idle") return;
    claim.current = "busy";
    startPrism(id)
      .then((m) => {
        claim.current = "idle";
        setMedia(m);
      })
      .catch((e) => {
        claim.current = "failed";
        setMediaError(errorText(e));
      });
  }

  // Asking also keeps hg-media's stream from being stopped as idle.
  function refreshMedia() {
    mediaStatus(id)
      .then((m) => {
        setMedia(m);
        setMediaError(undefined);
        if (m === null && live) claimPrism();
      })
      .catch((e) => {
        // While on hg-media, losing it is worth saying; on the relay it is not.
        if (media) setMediaError(errorText(e));
      });
  }
  useEffect(() => {
    if (live) refreshMedia();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, id]);
  useInterval(() => {
    if (live) refreshMedia();
  }, 2000);

  async function switchSource(to: "prism" | "youtube") {
    setSwitching(true);
    setMediaError(undefined);
    try {
      setMedia(to === "youtube" ? await startYouTube(id) : await startPrism(id));
    } catch (e) {
      setMediaError(errorText(e));
    } finally {
      setSwitching(false);
    }
  }

  // Any change to the show (a listing, a sale, a pin) reloads it; changes
  // that arrive together are merged into one reload.
  const scheduleReload = useDebounced(() => void show.reload());
  useEventStream(sh ? `/studio-api/shows/${id}/events` : undefined, sh?.last_event_id, LIVE_EVENTS, scheduleReload, () => void show.reload());

  useInterval(() => {
    if (!live || relayDisabled || source !== "relay") return;
    call(api.GET("/studio-api/shows/{id}/relay", { params: { path: { id } } }))
      .then(setRelay)
      .catch((e) => {
        if (e instanceof ApiError && e.code === "relay_disabled") setRelayDisabled(true);
      });
  }, 2000);

  async function transition(path: "start" | "end") {
    const ask = path === "start" ? t.setup.startConfirm : t.console.endConfirm;
    if (!confirm(ask)) return;
    setActionError(undefined);
    try {
      await call(
        path === "start"
          ? api.POST("/studio-api/shows/{id}/start", { params: { path: { id } } })
          : api.POST("/studio-api/shows/{id}/end", { params: { path: { id } } }),
      );
      if (path === "end" && media) {
        await stopMedia(id).catch(() => undefined);
        setMedia(null);
      }
      await show.reload();
    } catch (e) {
      setActionError(errorText(e));
    }
  }

  if (!sh) {
    return (
      <div className="page">
        <ErrorBanner text={show.error} onRetry={show.reload} />
        {!show.error && <p className="muted">{t.app.loading}</p>}
      </div>
    );
  }

  const started = sh.started_at ? (now - Date.parse(sh.started_at)) / 1000 : 0;
  const push = relay?.youtube_push
    ? relay.push_running && relay.push_restarts === 0
      ? t.console.youtubeOn
      : t.console.youtubeRetrying(relay.push_restarts)
    : t.console.youtubeOff;

  return (
    <div className="console">
      <header className="console-top">
        <Link to={`/shows/${id}/setup`} className="back" aria-label={t.setup.title}>
          <Icon name="back" />
        </Link>
        <div className="console-title">
          <b>{sh.title}</b>
          <span className="muted small">{t.app.name}</span>
        </div>
        <div className="grow" />
        {live ? (
          <>
            <LivePill />
            <span className="mono" title={t.console.elapsed}>
              {clock(started)}
            </span>
            {media?.source === "youtube" ? (
              <span className={"chip-status" + (media.receiving ? " ok" : "")} data-testid="media-status">
                {media.receiving
                  ? t.console.youtubeReceiving(media.delay_sec)
                  : media.state === "ended"
                    ? t.console.youtubeEnded
                    : media.state === "retrying"
                      ? t.console.youtubeReconnecting
                      : t.console.youtubeConnecting}
              </span>
            ) : media?.source === "prism" ? (
              <>
                <span className={"chip-status" + (media.receiving ? " ok" : "")} data-testid="media-status">
                  {media.receiving ? t.console.prismReceiving : t.console.prismWaiting}
                </span>
                {/* PRISM's broadcast always goes on to YouTube while PRISM is connected. */}
                {media.receiving && media.youtube_copy && (
                  <span
                    className={
                      "chip-status" +
                      (!media.youtube_copy.configured ? " warn" : media.youtube_copy.running ? " ok" : "")
                    }
                    data-testid="copy-status"
                    title={media.youtube_copy.configured ? media.youtube_copy.last_error || undefined : t.console.youtubeNoKeyHint}
                  >
                    {!media.youtube_copy.configured
                      ? t.console.youtubeNoKey
                      : media.youtube_copy.running
                        ? t.console.youtubeOn
                        : media.youtube_copy.restarts > 0
                          ? t.console.youtubeRetrying(media.youtube_copy.restarts)
                          : t.console.youtubeCopyStarting}
                  </span>
                )}
              </>
            ) : (
              <>
                <span className={"chip-status" + (relay?.receiving ? " ok" : "")} data-testid="relay-status">
                  {relayDisabled ? t.console.relayOff : relay?.receiving ? t.console.relayReceiving : t.console.relayWaiting}
                </span>
                {!relayDisabled && <span className="chip-status">{push}</span>}
              </>
            )}
            <span className="muted small">
              {t.console.viewers}: {t.console.viewersSoon}
            </span>
            <button className="btn btn-secondary btn-sm" onClick={() => void transition("end")}>
              {t.console.end}
            </button>
          </>
        ) : (
          <StatusTag status={sh.status} />
        )}
      </header>
      {!live && (
        <div className="banner">
          <span>{sh.status === "ended" ? t.console.ended : t.console.notLive}</span>
          {sh.status === "ended" && (
            <Link className="btn btn-primary btn-sm" to={`/shows/${id}/after`}>
              {t.after.openAfter}
            </Link>
          )}
          {(sh.status === "draft" || sh.status === "scheduled") && can("cs") && (
            <button className="btn btn-live btn-sm" onClick={() => void transition("start")}>
              {t.setup.start}
            </button>
          )}
        </div>
      )}
      <ErrorBanner text={actionError} />
      <div className="console-cols">
        <StreamPanel
          showId={id}
          live={live}
          source={source}
          relay={relay}
          relayDisabled={relayDisabled}
          media={media}
          mediaError={mediaError}
          hasYouTube={!!sh.youtube_video_id}
          switching={switching}
          onSource={(to) => void switchSource(to)}
          captures={captures}
          selected={selected?.id}
          onCapture={(c) => {
            setCaptures((list) => [c, ...list].slice(0, 8));
            setSelected(c);
            setCapturedAt(Date.now());
          }}
          onSelect={(c) => setSelected(c)}
        />
        <QuickListPanel
          showId={id}
          nextNumber={sh.next_number}
          live={live}
          capture={selected}
          capturedAt={capturedAt}
          onPublished={() => void show.reload()}
        />
        <PublishedList items={sh.items} onChanged={() => void show.reload()} />
      </div>
    </div>
  );
}

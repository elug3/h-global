import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLoaderData, useNavigate } from "react-router";
import { api, call, errorText, serverApi, type Show, type StudioItem, type StudioShow } from "../api/client";
import { useAuth } from "../auth";
import { Icon } from "../components/Icon";
import { isSoldOut, stockText, Thumb } from "../components/product";
import { ErrorBanner, LivePill, NumberBadge, StatusTag } from "../components/ui";
import { t } from "../i18n/ko";
import { clock, dateTime, won } from "../lib/format";
import { LIVE_EVENTS, useDebounced, useEventStream, useInterval, useLoad, useNow } from "../lib/hooks";
import { currentLive, type YouTubeCheck, type YouTubeLive } from "../youtube.server";
import type { Route } from "./+types/LiveNow";

/**
 * YouTube is queried only here, and only when hg-server has no live show.
 * A prepared show that already has a video id is left alone. The five-second
 * poll below reloads hg-server and does not run this loader.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const live = await shows(request, "live");
  if (!live || live.show) return { youtube: null };
  const next = await shows(request, "draft,scheduled");
  if (!next || next.show?.youtube_video_id) return { youtube: null };
  return { youtube: await currentLive() };
}

/** The first show in this status, or null when hg-server cannot be read. */
async function shows(request: Request, status: string) {
  try {
    const res = await serverApi(request).GET("/studio-api/shows", { params: { query: { status, limit: 1 } } });
    if (!res.response.ok) return null;
    return { show: res.data?.items[0] ?? null };
  } catch {
    return null;
  }
}

/** The one broadcast that is on air, and the products listed in it. */
export default function LiveNow() {
  const { youtube: check } = useLoaderData<typeof loader>();
  const liveList = useLoad(
    () => call(api.GET("/studio-api/shows", { params: { query: { status: "live", limit: 1 } } })),
    [],
  );
  const waiting = useLoad(
    () => call(api.GET("/studio-api/shows", { params: { query: { status: "draft,scheduled", limit: 1 } } })),
    [],
  );
  const current = liveList.data?.items[0];

  useInterval(() => {
    if (!current) void liveList.reload();
  }, 5000);

  if (!liveList.data && liveList.loading) {
    return (
      <div className="page">
        <p className="muted">{t.app.loading}</p>
      </div>
    );
  }

  // Both requests fail together when the server is unreachable. One banner is enough.
  const loadError = liveList.error ?? (current ? undefined : waiting.error);

  return (
    <div className="page page-wide">
      <header className="page-head">
        <h1>{t.liveNow.title}</h1>
      </header>
      <ErrorBanner
        text={loadError}
        onRetry={
          loadError
            ? () => {
                if (liveList.error) void liveList.reload();
                if (waiting.error) void waiting.reload();
              }
            : undefined
        }
      />
      {current ? (
        <OnAir
          id={current.id}
          onEnded={() => {
            void liveList.reload();
            void waiting.reload();
          }}
        />
      ) : (
        <Idle next={waiting.data?.items[0]} check={check} />
      )}
    </div>
  );
}

function OnAir({ id, onEnded }: { id: string; onEnded: () => void }) {
  const { can } = useAuth();
  const now = useNow();
  const show = useLoad(() => call(api.GET("/studio-api/shows/{id}", { params: { path: { id } } })), [id]);
  const reload = useDebounced(() => void show.reload());
  useEventStream(show.data ? `/studio-api/shows/${id}/events` : undefined, show.data?.last_event_id, LIVE_EVENTS, reload, () => void show.reload());
  const [error, setError] = useState<string>();
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  useEffect(() => {
    if (show.data && show.data.status !== "live") onEndedRef.current();
  }, [show.data]);

  async function end() {
    if (!confirm(t.console.endConfirm)) return;
    setError(undefined);
    try {
      await call(api.POST("/studio-api/shows/{id}/end", { params: { path: { id } } }));
      onEnded();
    } catch (e) {
      setError(errorText(e));
    }
  }

  const sh = show.data;
  if (!sh || sh.status !== "live") {
    return (
      <>
        <ErrorBanner text={show.error ?? error} onRetry={show.reload} />
        {!show.error && <p className="muted">{t.app.loading}</p>}
      </>
    );
  }

  const elapsed = sh.started_at ? (now - Date.parse(sh.started_at)) / 1000 : 0;
  return (
    <>
      <section className="card live-hero">
        <LivePill />
        <div className="live-hero-main">
          <h2>{sh.title}</h2>
          <span className="muted small">
            {t.shows.started} {dateTime(sh.started_at)}
            {" · "}
            <span className="mono">{clock(elapsed)}</span>
            {sh.host_name ? ` · ${sh.host_name}` : ""}
            {` · ${t.shows.items(sh.items.length)}`}
          </span>
        </div>
        <div className="live-actions">
          <Link className="btn btn-live" to={`/shows/${id}/live`}>
            {t.shows.openConsole}
          </Link>
          {can("cs") && (
            <button className="btn btn-secondary" onClick={() => void end()}>
              {t.console.end}
            </button>
          )}
        </div>
      </section>
      <ErrorBanner text={error} />
      <Items show={sh} onChanged={() => void show.reload()} />
    </>
  );
}

function Items({ show, onChanged }: { show: StudioShow; onChanged: () => void }) {
  const [error, setError] = useState<string>();
  const items = [...show.items].sort((a, b) => b.number - a.number);

  async function run(p: Promise<unknown>) {
    setError(undefined);
    try {
      await p;
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <section className="card section" data-testid="live-items">
      <div className="section-head">
        <div>
          <h2>{t.liveNow.products}</h2>
          <p className="muted small">{t.liveNow.productsHint}</p>
        </div>
        <span className="count">{items.length}</span>
      </div>
      <ErrorBanner text={error} />
      {items.length === 0 ? (
        <p className="muted">{t.liveNow.noProducts}</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t.after.colItem}</th>
              <th className="num-col">{t.console.price}</th>
              <th>{t.after.colStock}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <ItemRow key={it.id} it={it} run={run} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ItemRow({ it, run }: { it: StudioItem; run: (p: Promise<unknown>) => Promise<void> }) {
  const soldOut = isSoldOut(it.product);
  return (
    <tr className={soldOut ? "dim" : ""}>
      <td className="cell-product">
        <NumberBadge n={it.number} size="xs" />
        <Thumb product={it.product} size={40} />
        <span className="cell-title">
          <Link to={`/products/${it.product_id}`} state={{ from: "/live" }} className="strong ellipsis">
            {it.product.title}
          </Link>
          {it.pinned && <span className="tag">{t.console.pin}</span>}
        </span>
      </td>
      <td className="num-col strong">{won(it.product.price_won)}</td>
      <td className="muted">{soldOut ? t.console.soldOutLabel : stockText(it.product)}</td>
      <td>
        <div className="row-tight">
          <button
            className={"icon-btn pin" + (it.pinned ? " on" : "")}
            aria-pressed={it.pinned}
            title={it.pinned ? t.console.unpin : t.console.pin}
            aria-label={it.pinned ? t.console.unpin : t.console.pin}
            onClick={() =>
              void run(
                call(
                  it.pinned
                    ? api.POST("/studio-api/items/{id}/unpin", { params: { path: { id: it.id } } })
                    : api.POST("/studio-api/items/{id}/pin", { params: { path: { id: it.id } } }),
                ),
              )
            }
          >
            <Icon name="star" size={18} filled={it.pinned} />
          </button>
          <button
            className="btn btn-secondary btn-xs"
            onClick={() => {
              const v = prompt(t.console.newPrice, String(it.product.price_won));
              if (v === null) return;
              const n = Number(v.replace(/\D/g, ""));
              void run(call(api.PATCH("/studio-api/products/{id}", { params: { path: { id: it.product_id } }, body: { price_won: n } })));
            }}
          >
            {t.console.editPrice}
          </button>
          {!soldOut && (
            <button
              className="btn btn-secondary btn-xs"
              onClick={() => {
                if (confirm(t.console.soldOutConfirm)) {
                  void run(call(api.POST("/studio-api/items/{id}/sold-out", { params: { path: { id: it.id } } })));
                }
              }}
            >
              {t.console.soldOut}
            </button>
          )}
          <Link className="btn btn-secondary btn-xs" to={`/products/${it.product_id}`} state={{ from: "/live" }}>
            {t.liveNow.openProduct}
          </Link>
        </div>
      </td>
    </tr>
  );
}

/** Nothing is on air. One show can be prepared; there is no list of setup buttons. */
function Idle({ next, check }: { next?: Show; check: YouTubeCheck | null }) {
  const { can } = useAuth();
  const youtube = check?.status === "live" ? check.video : null;
  // Without a key, a handle or a working lookup, "nothing on air" would be a guess.
  const problem = check && check.status !== "live" && check.status !== "offline" ? t.liveNow.youtube[check.status] : null;
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [startingYt, setStartingYt] = useState(false);
  const [error, setError] = useState<string>();
  const [ytError, setYtError] = useState<string>();

  async function create(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(undefined);
    try {
      const sh = await call(api.POST("/studio-api/shows", { body: { title } }));
      navigate(`/shows/${sh.id}/setup`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCreating(false);
    }
  }

  async function start() {
    if (!next || !confirm(t.setup.startConfirm)) return;
    setError(undefined);
    try {
      if (!next.youtube_video_id && youtube) {
        await call(
          api.PATCH("/studio-api/shows/{id}", {
            params: { path: { id: next.id } },
            body: { youtube_url: youtube.videoId },
          }),
        );
      }
      await call(api.POST("/studio-api/shows/{id}/start", { params: { path: { id: next.id } } }));
      navigate(`/shows/${next.id}/live`);
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function startFromYouTube() {
    if (!youtube || !confirm(t.setup.startConfirm)) return;
    setStartingYt(true);
    setYtError(undefined);
    let created = "";
    try {
      const sh = await call(api.POST("/studio-api/shows", { body: { title: youtube.title, youtube_url: youtube.videoId } }));
      created = sh.id;
      await call(api.POST("/studio-api/shows/{id}/start", { params: { path: { id: sh.id } } }));
      navigate(`/shows/${sh.id}/live`);
    } catch (err) {
      if (created) {
        await api.DELETE("/studio-api/shows/{id}", { params: { path: { id: created } } }).catch(() => undefined);
      }
      setYtError(errorText(err));
    } finally {
      setStartingYt(false);
    }
  }

  return (
    <>
      <div className="card live-hero">
        <div className="live-hero-main">
          <h2>{problem ? problem.title : youtube ? t.liveNow.youtubeOnAir : t.liveNow.empty}</h2>
          <p className="muted small">{problem ? problem.hint : youtube ? t.liveNow.youtubeOnAirHint : t.liveNow.emptyHint}</p>
        </div>
      </div>
      <ErrorBanner text={error} />
      {next ? (
        <>
          {/* 방송 시작 on the prepared show attaches this video, so the card has no button of its own. */}
          {youtube && <YouTubeCard video={youtube} hint={t.liveNow.fromYouTubeNext} />}
          <section className="card show-row">
            <StatusTag status={next.status} />
            <div className="show-row-main">
              <b>{next.title}</b>
              <span className="muted small show-row-meta">
                <span>{t.liveNow.next}</span>
                {next.scheduled_at && (
                  <span>
                    {t.shows.scheduledAt} {dateTime(next.scheduled_at)}
                  </span>
                )}
                <span>{t.shows.items(next.next_number - 1)}</span>
              </span>
              <span className="muted small">{t.liveNow.nextHint}</span>
            </div>
            <div className="show-row-actions">
              <Link className="btn btn-secondary btn-sm" to={`/shows/${next.id}/setup`}>
                {t.shows.openSetup}
              </Link>
              {can("cs") && (
                <button className="btn btn-live btn-sm" onClick={() => void start()}>
                  {t.setup.start}
                </button>
              )}
            </div>
          </section>
        </>
      ) : (
        <>
          {youtube && (
            <YouTubeCard video={youtube} hint={t.liveNow.fromYouTube} error={ytError}>
              {can("cs") && (
                <button className="btn btn-live btn-sm" disabled={startingYt} onClick={() => void startFromYouTube()}>
                  {t.setup.start}
                </button>
              )}
            </YouTubeCard>
          )}
          {can("manager") && (
            <form className="card create-show" onSubmit={create}>
              <label className="field grow">
                <span>{t.shows.createTitle}</span>
                <input
                  required
                  maxLength={200}
                  placeholder={t.shows.titlePlaceholder}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <button className="btn btn-primary" disabled={creating || !title.trim()}>
                {t.shows.create}
              </button>
            </form>
          )}
        </>
      )}
    </>
  );
}

/** The channel's broadcast on YouTube, from the /live loader. */
function YouTubeCard({ video, hint, error, children }: { video: YouTubeLive; hint: string; error?: string; children?: ReactNode }) {
  return (
    <section className="card yt-live">
      {video.thumbnail && <img src={video.thumbnail} alt={video.title} />}
      <div className="yt-live-main">
        <b>{video.title}</b>
        <p className="muted small">{hint}</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

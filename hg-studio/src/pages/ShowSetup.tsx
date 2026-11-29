import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, call, errorText, type StudioShow, type Suggestion } from "../api/client";
import {
  deleteYouTubeKey,
  mediaIngest,
  newMediaKey,
  saveYouTubeKey,
  youtubeKey,
  type MediaIngest,
  type MediaKey,
  type YouTubeKeyInfo,
} from "../api/media";
import { useAuth } from "../auth";
import { Icon } from "../components/Icon";
import { COLOR, SIZE } from "../components/OptionPicker";
import { CopyButton, ErrorBanner, StatusTag, Stepper, Swatch, Toggle } from "../components/ui";
import { t } from "../i18n/ko";
import { dateTime, fromLocalInput, toLocalInput } from "../lib/format";
import { useInterval, useLoad } from "../lib/hooks";

export default function ShowSetup() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const show = useLoad(() => call(api.GET("/studio-api/shows/{id}", { params: { path: { id } } })), [id]);
  const [actionError, setActionError] = useState<string>();

  if (!show.data) {
    return (
      <div className="page">
        <ErrorBanner text={show.error} onRetry={show.reload} />
        {!show.error && <p className="muted">{t.app.loading}</p>}
      </div>
    );
  }
  const sh = show.data;
  const editable = can("manager");
  const before = sh.status === "draft" || sh.status === "scheduled";

  async function start() {
    if (!confirm(t.setup.startConfirm)) return;
    try {
      await call(api.POST("/studio-api/shows/{id}/start", { params: { path: { id } } }));
      navigate(`/shows/${id}/live`);
    } catch (e) {
      setActionError(errorText(e));
    }
  }

  async function remove() {
    if (!confirm(t.setup.deleteConfirm)) return;
    try {
      await call(api.DELETE("/studio-api/shows/{id}", { params: { path: { id } } }));
      navigate("/live", { replace: true });
    } catch (e) {
      setActionError(errorText(e));
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <Link to={sh.status === "ended" ? `/shows/${id}/after` : "/live"} className="back" aria-label={sh.status === "ended" ? t.after.title : t.nav.live}>
          <Icon name="back" />
        </Link>
        <h1>{sh.title}</h1>
        <StatusTag status={sh.status} />
        <div className="grow" />
        <Link className="btn btn-secondary" to={`/shows/${id}/live`}>
          {t.setup.openConsole}
        </Link>
        {before && editable && (
          <button className="btn btn-secondary btn-danger-text" onClick={() => void remove()}>
            {t.setup.delete}
          </button>
        )}
        {before && (
          <button className="btn btn-live" onClick={() => void start()}>
            {t.setup.start}
          </button>
        )}
      </header>
      <ErrorBanner text={actionError} />
      <div className="setup-grid">
        <div className="col">
          <DetailsForm show={sh} editable={editable} onSaved={(s) => show.setData({ ...sh, ...s })} />
        </div>
        <div className="col">
          {editable && <PrismCard />}
          {editable && <YouTubeKeyCard />}
          <OnAirListing />
        </div>
      </div>
    </div>
  );
}

function DetailsForm({
  show,
  editable,
  onSaved,
}: {
  show: StudioShow;
  editable: boolean;
  onSaved: (s: Partial<StudioShow>) => void;
}) {
  const [title, setTitle] = useState(show.title);
  const [youtube, setYoutube] = useState(show.youtube_video_id ? `https://youtu.be/${show.youtube_video_id}` : "");
  const [scheduledAt, setScheduledAt] = useState(toLocalInput(show.scheduled_at));
  const [host, setHost] = useState(show.host_name);
  const [days, setDays] = useState(show.display_days_after);
  const [scheduled, setScheduled] = useState(show.status === "scheduled");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const before = show.status === "draft" || show.status === "scheduled";

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      const s = await call(
        api.PATCH("/studio-api/shows/{id}", {
          params: { path: { id: show.id } },
          body: {
            title,
            youtube_url: youtube,
            scheduled_at: fromLocalInput(scheduledAt),
            host_name: host,
            display_days_after: days,
            ...(before ? { status: scheduled ? "scheduled" : "draft" } : {}),
          },
        }),
      );
      onSaved(s);
      setMsg({ ok: true, text: t.setup.saved });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card section" onSubmit={save}>
      <h2>{t.setup.details}</h2>
      <fieldset disabled={!editable}>
        <label className="field">
          <span>{t.shows.titleField}</span>
          <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span>{t.setup.youtube}</span>
          <input value={youtube} placeholder="https://youtu.be/…" onChange={(e) => setYoutube(e.target.value)} />
          <small className="muted">{t.setup.youtubeHint}</small>
        </label>
        <div className="two">
          <label className="field">
            <span>{t.setup.scheduledAt}</span>
            <input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
          </label>
          <label className="field">
            <span>{t.setup.host}</span>
            <input value={host} maxLength={100} onChange={(e) => setHost(e.target.value)} />
          </label>
        </div>
        <div className="field">
          <span>{t.setup.days}</span>
          <Stepper label={t.setup.days} value={days} min={0} max={365} format={t.setup.daysUnit} onChange={setDays} />
          <small className="muted">{t.setup.daysHint}</small>
        </div>
        {before && (
          <div className="field">
            <Toggle checked={scheduled} onChange={setScheduled} label={t.setup.markScheduled} />
            <small className="muted">{t.setup.markScheduledHint}</small>
          </div>
        )}
        {editable && (
          <div className="row">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? t.app.saving : t.app.save}
            </button>
            {msg && <span className={msg.ok ? "ok" : "error"}>{msg.text}</span>}
          </div>
        )}
      </fieldset>
    </form>
  );
}

/**
 * PRISM's custom RTMP destination, the same for every show. The stream key is
 * shown once, right after it is made; hg-media keeps only its hash, so a lost
 * key is replaced, not looked up.
 */
function PrismCard() {
  const [ingest, setIngest] = useState<MediaIngest>();
  const [made, setMade] = useState<MediaKey>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // Polled, so the broadcaster sees PRISM connect while setting it up.
  function load() {
    mediaIngest()
      .then((i) => {
        setIngest(i);
        setError(undefined);
      })
      .catch((e) => setError(errorText(e)));
  }
  useEffect(load, []);
  useInterval(load, 3000);

  async function makeKey() {
    if (ingest?.has_key && !confirm(t.setup.prismRenewConfirm)) return;
    setBusy(true);
    setError(undefined);
    try {
      setMade(await newMediaKey());
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card section" data-testid="prism-ingest">
      <div className="col-head">
        <h2>{t.setup.prism}</h2>
        {ingest && (
          <span className={"chip-status" + (ingest.connected ? " ok" : "")} data-testid="prism-connected">
            {ingest.connected ? t.setup.prismConnected : t.setup.prismNotConnected}
          </span>
        )}
      </div>
      <p className="muted small">{t.setup.prismHint}</p>
      <ErrorBanner text={error} />
      {ingest && (
        <>
          <div className="field">
            <span>{t.setup.prismServer}</span>
            <div className="copy-row">
              <code className="mono">{ingest.server}</code>
              <CopyButton text={ingest.server} />
            </div>
          </div>
          <div className="field">
            <span>{t.setup.prismKey}</span>
            {made ? (
              <>
                <div className="banner banner-warn small">{t.setup.prismKeyOnce}</div>
                <div className="copy-row">
                  <code className="mono" data-testid="prism-new-key">
                    {made.stream_key}
                  </code>
                  <CopyButton text={made.stream_key} />
                </div>
                <button className="btn btn-secondary btn-sm" onClick={() => setMade(undefined)}>
                  {t.setup.prismKeyDone}
                </button>
              </>
            ) : (
              <>
                <p className="muted small" data-testid="prism-key-state">
                  {ingest.has_key ? t.setup.prismKeyMade(dateTime(ingest.key_created_at)) : t.setup.prismNoKey}
                </p>
                {ingest.has_key && <p className="muted small">{t.setup.prismRenewHint}</p>}
                <button
                  className={"btn btn-sm " + (ingest.has_key ? "btn-secondary" : "btn-primary")}
                  disabled={busy}
                  onClick={() => void makeKey()}
                  data-testid="prism-make-key"
                >
                  <Icon name="refresh" size={16} />
                  {ingest.has_key ? t.setup.prismRenewKey : t.setup.prismNewKey}
                </button>
              </>
            )}
          </div>
          {!ingest.youtube_key_set && (
            <div className="banner banner-warn small" data-testid="prism-no-youtube">
              {t.setup.prismNoYouTube}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function OnAirListing() {
  const [colors, setColors] = useState<Suggestion[]>([]);
  const [sizes, setSizes] = useState<Suggestion[]>([]);
  useEffect(() => {
    const load = (option: string, set: (s: Suggestion[]) => void) =>
      call(api.GET("/studio-api/catalog/suggestions", { params: { query: { option } } }))
        .then((r) => set(r.items.slice(0, 8)))
        .catch(() => set([]));
    load(COLOR, setColors);
    load(SIZE, setSizes);
  }, []);
  const recent = [...colors, ...sizes].filter((v, i, all) => all.findIndex((x) => x.label === v.label) === i);
  return (
    <section className="card section" data-testid="on-air-listing">
      <h2>{t.setup.onAir}</h2>
      <ol className="howto">
        {t.setup.onAirSteps.map((step, i) => (
          <li key={i}>
            <span className="sn">{i + 1}</span>
            {step}
          </li>
        ))}
      </ol>
      <p className="muted small">{t.setup.noPreparation}</p>
      <div className="field">
        <span>{t.setup.recentOptions}</span>
        {recent.length === 0 ? (
          <p className="muted small">{t.setup.noRecentOptions}</p>
        ) : (
          <div className="chips">
            {recent.map((v) => (
              <span key={v.label} className="chip">
                <Swatch hex1={v.hex1} hex2={v.hex2} size={12} />
                {v.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The channel's YouTube stream key: hg-media sends PRISM's broadcast on to
 * YouTube with it whenever PRISM is connected. Saved once; only its last four
 * characters come back.
 */
function YouTubeKeyCard() {
  const [info, setInfo] = useState<YouTubeKeyInfo>();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();

  useEffect(() => {
    youtubeKey()
      .then(setInfo)
      .catch((e) => setMsg({ ok: false, text: errorText(e) }));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(undefined);
    try {
      const had = info?.set;
      setInfo(await saveYouTubeKey(value));
      setValue("");
      setEditing(false);
      setMsg({ ok: true, text: had ? t.setup.youtubeKeyChangedNote : t.setup.saved });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(t.setup.youtubeKeyDeleteConfirm)) return;
    setBusy(true);
    setMsg(undefined);
    try {
      await deleteYouTubeKey();
      setInfo({ set: false, hint: "", saved_at: null });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card section" data-testid="youtube-key">
      <h2>{t.setup.youtubeOut}</h2>
      <p className="muted small">{t.setup.youtubeOutHint}</p>
      {info && (
        <div className="field">
          <span>{t.setup.youtubeKey}</span>
          {info.set && !editing ? (
            <>
              <p className="small" data-testid="youtube-key-state">
                {t.setup.youtubeKeySaved(info.hint, dateTime(info.saved_at))}
              </p>
              <div className="row">
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setEditing(true)}>
                  {t.setup.youtubeKeyChange}
                </button>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void remove()}>
                  {t.setup.youtubeKeyDelete}
                </button>
              </div>
            </>
          ) : (
            <form className="row" onSubmit={(e) => void save(e)}>
              <input
                type="password"
                autoComplete="off"
                aria-label={t.setup.youtubeKey}
                placeholder={t.setup.youtubeKeyPlaceholder}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                data-testid="youtube-key-input"
              />
              <button className="btn btn-primary btn-sm" disabled={busy || !value.trim()}>
                {t.setup.youtubeKeySave}
              </button>
              {info.set && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)}>
                  {t.setup.youtubeKeyCancel}
                </button>
              )}
            </form>
          )}
          {!info.set && !editing && <p className="muted small">{t.setup.youtubeKeyMissing}</p>}
        </div>
      )}
      {msg && (msg.ok ? <p className="muted small">{msg.text}</p> : <ErrorBanner text={msg.text} />)}
    </section>
  );
}

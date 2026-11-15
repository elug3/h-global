import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, call, type Capture } from "../api/client";
import { PublishedList } from "../components/console/PublishedList";
import { QuickListPanel } from "../components/console/QuickListPanel";
import { VideoPanel } from "../components/console/VideoPanel";
import { Icon } from "../components/Icon";
import { ErrorBanner, StatusTag } from "../components/ui";
import { t } from "../i18n/ko";
import { useLoad } from "../lib/hooks";

/**
 * 방송 후 상품 등록 (plan 5.8): listing products after the stream from its
 * YouTube video, with the live console's quick listing and published list.
 */
export default function ListAfter() {
  const { id = "" } = useParams();
  const show = useLoad(() => call(api.GET("/studio-api/shows/{id}", { params: { path: { id } } })), [id]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [selected, setSelected] = useState<Capture>();
  const [capturedAt, setCapturedAt] = useState<number>();

  const sh = show.data;
  if (!sh) {
    return (
      <div className="page">
        <ErrorBanner text={show.error} onRetry={show.reload} />
        {!show.error && <p className="muted">{t.app.loading}</p>}
      </div>
    );
  }
  const ended = sh.status === "ended";

  return (
    <div className="console">
      <header className="console-top">
        <Link to={`/shows/${id}/after`} className="back" aria-label={t.after.title}>
          <Icon name="back" />
        </Link>
        <div className="console-title">
          <b>{sh.title}</b>
          <span className="muted small">{t.listAfter.title}</span>
        </div>
        <div className="grow" />
        <StatusTag status={sh.status} />
      </header>
      {ended ? (
        <div className="banner">
          <span>{t.listAfter.period(sh.display_days_after)}</span>
        </div>
      ) : (
        <div className="banner">
          <span>{t.listAfter.notEnded}</span>
          <Link className="btn btn-primary btn-sm" to={`/shows/${id}/live`}>
            {t.listAfter.openConsole}
          </Link>
        </div>
      )}
      <div className="console-cols">
        <VideoPanel
          showId={id}
          videoId={sh.youtube_video_id}
          canUse={ended}
          captures={captures}
          selected={selected?.id}
          onCapture={(c) => {
            setCaptures((list) => [c, ...list].slice(0, 8));
            setSelected(c);
            setCapturedAt(Date.now());
          }}
          onSelect={setSelected}
        />
        <QuickListPanel
          showId={id}
          nextNumber={sh.next_number}
          live={ended}
          capture={selected}
          capturedAt={capturedAt}
          onPublished={() => void show.reload()}
        />
        <PublishedList items={sh.items} onChanged={() => void show.reload()} />
      </div>
    </div>
  );
}

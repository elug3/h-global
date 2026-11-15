import { Link } from "react-router";
import { api, call, type Show } from "../api/client";
import { ErrorBanner, StatusTag } from "../components/ui";
import { t } from "../i18n/ko";
import { dateTime } from "../lib/format";
import { useLoad } from "../lib/hooks";

/** Ended shows only. One broadcast runs at a time, so this list does not prepare the next one. */
export default function Shows() {
  const { data, error, loading, reload } = useLoad(
    () => call(api.GET("/studio-api/shows", { params: { query: { status: "ended", limit: 50 } } })),
    [],
  );

  const shows = data?.items ?? [];
  return (
    <div className="page">
      <header className="page-head">
        <h1>{t.shows.title}</h1>
      </header>
      <ErrorBanner text={error} onRetry={reload} />
      {loading && !data ? (
        <p className="muted">{t.app.loading}</p>
      ) : shows.length === 0 ? (
        <p className="muted empty">{t.shows.empty}</p>
      ) : (
        <ul className="show-list">
          {shows.map((sh: Show) => (
            <li key={sh.id} className="card show-row">
              <StatusTag status={sh.status} />
              <div className="show-row-main">
                <b>{sh.title}</b>
                <span className="muted small show-row-meta">
                  {sh.ended_at && (
                    <span>
                      {t.shows.endedAt} {dateTime(sh.ended_at)}
                    </span>
                  )}
                  {sh.started_at && (
                    <span>
                      {t.shows.started} {dateTime(sh.started_at)}
                    </span>
                  )}
                  <span>{t.shows.items(sh.next_number - 1)}</span>
                </span>
              </div>
              <div className="show-row-actions">
                <Link className="btn btn-primary btn-sm" to={`/shows/${sh.id}/after`}>
                  {t.after.openAfter}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

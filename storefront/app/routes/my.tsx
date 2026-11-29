import { Link, useLoaderData, useNavigate } from "react-router";
import { api, load, serverApi, type Order } from "../api/client";
import { Icon, OrderStatus, Photo } from "../components/ui";
import { t } from "../i18n/ko";
import { dotDate, won } from "../lib/format";
import type { Route } from "./+types/my";

export async function loader({ request }: Route.LoaderArgs) {
  const api = serverApi(request);
  const [me, orders] = await Promise.all([
    load(request, api.GET("/api/me")),
    load(request, api.GET("/api/orders", { params: { query: { limit: 100 } } })),
  ]);
  return { me, orders: orders.items };
}

export function meta() {
  return [{ title: `${t.my.title} — ${t.app.name}` }, { name: "robots", content: "noindex" }];
}

/** P123456789012 → P••••••••9012 */
const maskPCCC = (s: string) => (s.length > 5 ? s[0] + "•".repeat(s.length - 5) + s.slice(-4) : s);

/**
 * 마이 (boards I and J): my info and my orders. The phone, address and customs
 * code are the ones from the latest order (hg-server keeps no address book).
 */
export default function MyPage() {
  const { me, orders } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const last: Order | undefined = orders.find((o) => o.shipping?.address1);
  const ship = last?.shipping;

  async function logout() {
    await api.POST("/api/auth/logout").catch(() => undefined);
    navigate("/", { replace: true });
  }

  return (
    <main className="wrap my-page">
      <h1 className="page-h">{t.my.title}</h1>
      <div className="my-cols">
        <div className="my-left">
          <section className="card-box info-card" aria-label={t.my.title}>
            <div className="who">
              <span className="avatar">
                <Icon name="user" size={26} />
              </span>
              <span className="who-t">
                <b>{t.my.sir(me.name || me.email)}</b>
                <span>{me.email}</span>
              </span>
            </div>
            <dl className="kv">
              {ship ? (
                <>
                  <div>
                    <dt>{t.my.phone}</dt>
                    <dd>{ship.phone}</dd>
                  </div>
                  <div>
                    <dt>{t.my.address}</dt>
                    <dd>
                      {ship.address1} {ship.address2}
                      <br />({ship.postcode})
                    </dd>
                  </div>
                  {ship.pccc && (
                    <div>
                      <dt>{t.my.pccc}</dt>
                      <dd>
                        <span className="mono">{maskPCCC(ship.pccc)}</span>
                        <span className="ok-note">{t.my.pcccSaved}</span>
                      </dd>
                    </div>
                  )}
                </>
              ) : (
                <div>
                  <dt>{t.my.address}</dt>
                  <dd className="muted">{t.my.noAddress}</dd>
                </div>
              )}
              <div>
                <dt>{t.my.login}</dt>
                <dd>{t.my.email}</dd>
              </div>
            </dl>
          </section>
          <section className="card-line help-card">
            <div className="help-row">
              <b>{t.chrome.support}</b>
              <span className="muted">{t.chrome.supportLines[0]}</span>
            </div>
            <button type="button" className="help-row linkish" onClick={() => void logout()}>
              {t.nav.logout}
            </button>
          </section>
        </div>

        <section className="card-line orders-card" aria-label={t.my.orders}>
          <div className="oc-head">
            <h2>{t.my.orders}</h2>
            <Link to="/orders" className="sec-link">
              {t.my.seeAll}
              <Icon name="chev" size={16} />
            </Link>
          </div>
          <div className="ostat">
            {t.my.groups.map((g) => (
              <div key={g.label}>
                <b>{orders.filter((o) => g.statuses.includes(o.status)).length}</b>
                <span>{g.label}</span>
              </div>
            ))}
          </div>
          {orders.length === 0 ? (
            <div className="empty center-col">
              <p className="muted">{t.my.noOrders}</p>
              <Link to="/products" className="btn btn-sec btn-sm">
                {t.my.toProducts}
              </Link>
            </div>
          ) : (
            <ul className="orecent" data-testid="recent-orders">
              {orders.slice(0, 3).map((o) => (
                <li key={o.id}>
                  <Link to={`/orders/${o.id}`} className="orow">
                    <Photo src={o.lines[0]?.photo_url} size={64} radius={10} />
                    <span className="orow-t">
                      <span className="orow-top">
                        <OrderStatus status={o.status} />
                        <span className="muted">
                          {dotDate(o.created_at)} · {o.number}
                        </span>
                      </span>
                      <b>
                        {o.lines[0]?.title}
                        {o.lines.length > 1 && t.my.more(o.lines.length - 1)}
                      </b>
                      {o.tracking_number && <span className="muted small">{t.orders.tracking(o.carrier, o.tracking_number)}</span>}
                      <span className="price m-only">{won(o.total_won)}</span>
                    </span>
                    <span className="price d-only">{won(o.total_won)}</span>
                    <Icon name="chev" size={18} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

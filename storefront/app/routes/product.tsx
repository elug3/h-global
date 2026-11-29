import { useRef, useState } from "react";
import { Link, useLoaderData, useSearchParams } from "react-router";
import { load, originOf, serverApi, type Product } from "../api/client";
import { BuyPanel } from "../components/BuyPanel";
import { ProductCard } from "../components/ItemCard";
import { Badge, Icon, type IconName } from "../components/ui";
import { t } from "../i18n/ko";
import { won } from "../lib/format";
import { isNew } from "../lib/product";
import type { Route } from "./+types/product";

export async function loader({ request, params }: Route.LoaderArgs) {
  const api = serverApi(request);
  const [product, others] = await Promise.all([
    load(request, api.GET("/api/products/{id}", { params: { path: { id: params.id } } })),
    api.GET("/api/products", { params: { query: { in_stock: true, limit: 5 } } }).then((r) => r.data?.items ?? []),
  ]);
  const related = others.filter((o) => o.id !== product.id).slice(0, 4);
  return { product, related, origin: originOf(request), now: Date.now() };
}

/** On phones the Buy bar takes the tab bar's place. */
export const handle = { buyBar: true };

/** Title, price and photo for links shared on KakaoTalk (the reason for server rendering). */
export function meta({ loaderData: data }: Route.MetaArgs) {
  if (!data) return [];
  const { product: p, origin } = data;
  const desc = `${won(p.price_won)}${p.description ? " · " + p.description.slice(0, 80) : ""}`;
  return [
    { title: `${p.title} — ${t.app.name}` },
    { name: "description", content: desc },
    { property: "og:type", content: "product" },
    { property: "og:title", content: `${p.title} ${won(p.price_won)}` },
    { property: "og:description", content: desc },
    ...(p.photos[0] ? [{ property: "og:image", content: origin + p.photos[0] }] : []),
  ];
}

/** Product page (boards C and D). */
export default function ProductPage() {
  const { product: p, related, now } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const specs = Object.entries(p.specs);
  return (
    <main className="wrap product-page">
      <nav className="crumbs d-only" aria-label={t.product.breadcrumb}>
        <Link to="/">{t.product.home}</Link>
        <span aria-hidden="true">›</span>
        <Link to="/products">{t.nav.products}</Link>
        <span aria-hidden="true">›</span>
        <span aria-current="page">{p.title}</span>
      </nav>

      <div className="pdp-grid">
        <Gallery product={p} />
        <div className="pdp-info">
          {(isNew(p, now) || p.inspection.length > 0) && (
            <div className="badges">
              {isNew(p, now) && <Badge kind="new">{t.product.newBadge}</Badge>}
              {p.inspection.length > 0 && <Badge kind="inspected">{t.product.inspected}</Badge>}
            </div>
          )}
          <h1 className="ptitle">{p.title}</h1>
          <div className="pprice">{won(p.price_won)}</div>
          <p className="pship">{t.product.shipNote}</p>
          <hr />
          <BuyPanel product={p} initialVariant={params.get("buy") ?? undefined} initialQty={Number(params.get("qty")) || 1} />
          <ul className="assure">
            {t.product.assurance.map((a) => (
              <li key={a.title}>
                <Icon name={a.icon as IconName} size={22} />
                <span>
                  <b>{a.title}</b>
                  <span>{a.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <nav className="ptabs d-only" aria-label={t.product.detailsTitle}>
        <a href="#details" className="on">
          {t.product.detailsTitle}
        </a>
        {p.inspection.length > 0 && <a href="#inspection">{t.product.inspection}</a>}
        <a href="#shipping">{t.product.shipping}</a>
      </nav>
      <div className="pdetails">
        <section id="details" className="pd-about">
          <h2 className="secttl">{t.product.detailsTitle}</h2>
          {p.description && <p className="desc">{p.description}</p>}
          {specs.length > 0 && (
            <dl className="specs">
              {specs.map(([k, v]) => (
                <div key={k} className="spec">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
        {p.inspection.length > 0 && (
          <section id="inspection" className="pd-insp" data-testid="product-inspection">
            <h2 className="secttl">{t.product.inspection}</h2>
            <p className="isub">
              <Icon name="check" size={16} stroke={2.2} /> {t.product.inspectionHint}
            </p>
            <div className="insp">
              {p.inspection.map((m) =>
                m.kind.includes("video") ? (
                  <video key={m.url} src={m.url} controls preload="metadata" playsInline />
                ) : (
                  <a key={m.url} href={m.url} target="_blank" rel="noreferrer">
                    <img src={m.url} alt="" loading="lazy" />
                  </a>
                ),
              )}
            </div>
          </section>
        )}
        <section id="shipping" className="pd-ship">
          <h2 className="secttl">{t.product.shipping}</h2>
          <dl className="specs">
            {t.product.shippingRows.map(([k, v]) => (
              <div key={k} className="spec wide">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      {related.length > 0 && (
        <section className="section related">
          <div className="sec-head">
            <h2>{t.product.related}</h2>
            <Link to="/products" className="sec-link d-only">
              {t.home.seeAll}
            </Link>
          </div>
          <div className="pgrid">
            {related.map((r) => (
              <ProductCard key={r.id} product={r} now={now} />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

/** Photos: thumbnails and the big photo on desktop; a swipeable strip with dots on phones. */
function Gallery({ product: p }: { product: Product }) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const go = (i: number) => track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: "smooth" });
  return (
    <div className="gal" aria-label="사진">
      {p.photos.length > 1 && (
        <div className="thumbs d-only">
          {p.photos.map((src, i) => (
            <button key={src} type="button" className={"thumb" + (i === at ? " on" : "")} aria-label={t.product.photo(i + 1)} onClick={() => go(i)}>
              <img src={src} alt="" />
            </button>
          ))}
        </div>
      )}
      <div className="gal-main">
        <div className="gal-track" ref={track} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
          {p.photos.length === 0 ? (
            <span className="photo photo-empty gal-img" />
          ) : (
            p.photos.map((src, i) => <img key={src} className="gal-img" src={src} alt={`${p.title} ${i + 1}`} />)
          )}
        </div>
        {p.photos.length > 1 && (
          <>
            <span className="galc d-only">{t.product.photoCount(at + 1, p.photos.length)}</span>
            <span className="gdots m-only" aria-hidden="true">
              {p.photos.map((src, i) => (
                <i key={src} className={i === at ? "on" : ""} />
              ))}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

import { useLoaderData, useSearchParams } from "react-router";
import { load, originOf, serverApi } from "../api/client";
import { BuyPanel } from "../components/BuyPanel";
import { Icon } from "../components/ui";
import { t } from "../i18n/ko";
import { won } from "../lib/format";
import type { Route } from "./+types/product";

export async function loader({ request, params }: Route.LoaderArgs) {
  const product = await load(request, serverApi(request).GET("/api/products/{id}", { params: { path: { id: params.id } } }));
  return { product, origin: originOf(request) };
}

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

/** Product page (board 4). */
export default function ProductPage() {
  const { product: p } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const specs = Object.entries(p.specs);
  return (
    <main className="page product-page">
      <div className="pdp-grid">
        <div className="gal" aria-label="사진">
          <div className="gal-track">
            {p.photos.length === 0 ? (
              <span className="photo photo-empty gal-img" />
            ) : (
              p.photos.map((src, i) => <img key={src} className="gal-img" src={src} alt={`${p.title} ${i + 1}`} />)
            )}
          </div>
          {p.photos.length > 1 && <span className="galc">{t.product.photoCount(1, p.photos.length)}</span>}
        </div>
        <div className="pdp-info">
          <h1 className="ptitle">{p.title}</h1>
          <div className="pprice">{won(p.price_won)}</div>
          <BuyPanel product={p} initialVariant={params.get("buy") ?? undefined} initialQty={Number(params.get("qty")) || 1} />
          {(specs.length > 0 || p.description) && (
            <section>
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
          )}
          {p.inspection.length > 0 && (
            <section>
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
        </div>
      </div>
    </main>
  );
}

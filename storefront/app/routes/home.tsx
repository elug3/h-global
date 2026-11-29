import { useRef, useState } from "react";
import { Link, useLoaderData } from "react-router";
import { serverApi, type ItemView, type Product, type ShowView } from "../api/client";
import { ProductCard } from "../components/ItemCard";
import { Badge, Icon, Photo } from "../components/ui";
import { t } from "../i18n/ko";
import { dateTime, lastDays, won } from "../lib/format";
import type { Route } from "./+types/home";

export async function loader({ request }: Route.LoaderArgs) {
  const api = serverApi(request);
  const now = Date.now();
  const weekAgo = lastDays(7, now);
  const [current, onSale, fresh] = await Promise.all([
    api.GET("/api/shows/current").then((r) => r.data?.show ?? null),
    api.GET("/api/products", { params: { query: { in_stock: true, limit: 8 } } }).then((r) => r.data ?? { items: [], total: 0 }),
    api.GET("/api/products", { params: { query: { from: weekAgo, limit: 2 } } }).then((r) => r.data ?? { items: [], total: 0 }),
  ]);
  return { current, onSale, fresh, weekAgo, now };
}

/**
 * 라이브 (boards E, F): the banners, then what the stream is selling. During
 * a stream the red banner shows the item being presented with Buy now, and
 * the list is the stream's items; otherwise the products on sale.
 */
export default function Home() {
  const { current, onSale, fresh, weekAgo, now } = useLoaderData<typeof loader>();
  const live = current?.status === "live" ? current : null;
  const newLink = `/products?from=${weekAgo}`;
  // Newest first: the last item listed is the one on screen.
  const items = live ? [...live.items].sort((a, b) => b.number - a.number) : [];
  return (
    <main className="home">
      <section className="wrap banners" aria-label="배너">
        <Carousel>
          {live && <LiveSlide show={live} item={items[0]} />}
          {current?.status === "scheduled" && <NextSlide show={current} />}
          <BrandSlide to={newLink} photos={onSale.items.slice(0, 3)} />
        </Carousel>
        <div className="promos">
          <Link to={newLink} className="promo dark">
            <span className="promo-copy">
              <span className="eyebrow">{t.home.newEyebrow}</span>
              <b className="pre">{t.home.newTitle(fresh.total)}</b>
              <span className="promo-cta">{t.home.newCta}</span>
            </span>
            {fresh.items.map((p) => (
              <Photo key={p.id} src={p.photos[0]} radius={12} />
            ))}
          </Link>
          <div className="promo light">
            <span className="promo-copy">
              <span className="eyebrow">{t.home.inspEyebrow}</span>
              <b className="pre">{t.home.inspTitle}</b>
              <span className="promo-sub">{t.home.inspBody}</span>
            </span>
            <span className="promo-icon" aria-hidden="true">
              <Icon name="camera" size={40} stroke={1.5} />
            </span>
          </div>
        </div>
      </section>

      <section className="wrap section" id="on-air">
        <div className="sec-head">
          <div>
            <h2>{live ? t.home.onAirTitle : t.home.onSale}</h2>
            <p className="muted">
              {live ? t.home.onAirSub(items.filter((i) => i.product.buyable).length) : t.home.onSaleSub(onSale.total)}
            </p>
          </div>
          <Link to="/products" className="sec-link d-only">
            {t.home.seeAll}
          </Link>
        </div>
        {live && items.length > 0 ? (
          <div className="pgrid" data-testid="items">
            {items.map((i) => (
              <ProductCard key={i.id} product={i.product} number={i.number} now={now} />
            ))}
          </div>
        ) : onSale.items.length > 0 ? (
          <div className="pgrid" data-testid="products">
            {onSale.items.map((p) => (
              <ProductCard key={p.id} product={p} now={now} />
            ))}
          </div>
        ) : (
          <p className="muted empty">{t.home.empty}</p>
        )}
        <Link to="/products" className="btn btn-sec full m-only">
          {t.home.seeAllButton}
        </Link>
      </section>
    </main>
  );
}

/** Slides that snap side by side, with dots to jump between them. */
function Carousel({ children }: { children: React.ReactNode[] }) {
  const slides = children.filter(Boolean);
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  return (
    <div className="carousel">
      <div
        className="car-track"
        ref={track}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAt(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {slides}
      </div>
      {slides.length > 1 && (
        <div className="dots">
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              className={"dot" + (i === at ? " on" : "")}
              aria-label={t.home.slide(i + 1)}
              aria-current={i === at}
              onClick={() => track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: "smooth" })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function LiveSlide({ show, item }: { show: ShowView; item?: ItemView }) {
  return (
    <div className="slide live" data-testid="live-banner">
      <div className="slide-copy">
        <div className="onair">
          <span className="livepill">
            <i />
            LIVE
          </span>
          <span>{t.home.onAirNow}</span>
        </div>
        <h1 className="slide-title">{show.title}</h1>
        <p className="slide-body pre d-only">{t.home.liveBody}</p>
        <div className="slide-ctas">
          {show.watch_url && (
            <a className="btn btn-white" href={show.watch_url} target="_blank" rel="noreferrer">
              {t.home.watchOnYoutube}
            </a>
          )}
          <a className="slide-link d-only" href="#on-air">
            {t.home.jumpToItems}
          </a>
        </div>
      </div>
      {item && <NowOnAir item={item} />}
    </div>
  );
}

/** The item on screen right now, with Buy now. */
function NowOnAir({ item }: { item: ItemView }) {
  const p: Product = item.product;
  return (
    <Link to={`/products/${p.id}`} className="nowcard" data-testid="now-on-air">
      <Photo src={p.photos[0]} radius={12} alt={p.title} />
      <span className="now-info">
        <span className="now-tag">
          <Badge kind="number">{t.product.number(item.number)}</Badge>
          <span>{t.home.showingNow}</span>
        </span>
        <span className="now-row">
          <span className="now-text">
            <b>{p.title}</b>
            <span className="price">{won(p.price_won)}</span>
          </span>
          <span className="btn btn-pri btn-sm">{p.buyable ? t.home.buy : t.product.soldOut}</span>
        </span>
      </span>
    </Link>
  );
}

function NextSlide({ show }: { show: ShowView }) {
  return (
    <div className="slide dark" data-testid="next-show">
      <div className="slide-copy">
        <span className="eyebrow">{t.home.next}</span>
        <h2 className="slide-title">{show.title}</h2>
        {show.scheduled_at && <p className="slide-when">{dateTime(show.scheduled_at)}</p>}
        <p className="slide-body d-only">{t.home.nextBody}</p>
        {show.watch_url && (
          <div className="slide-ctas">
            <a className="btn btn-white" href={show.watch_url} target="_blank" rel="noreferrer">
              {t.home.nextOnYoutube}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

function BrandSlide({ to, photos }: { to: string; photos: Product[] }) {
  return (
    <div className="slide dark">
      <div className="slide-copy">
        <span className="eyebrow">{t.home.brandEyebrow}</span>
        <h2 className="slide-title pre">{t.home.brandTitle}</h2>
        <p className="slide-body pre d-only">{t.home.brandBody}</p>
        <p className="slide-body m-only">{t.home.brandBodyShort}</p>
        <div className="slide-ctas">
          <Link className="btn btn-white" to={to}>
            {t.home.brandCta}
          </Link>
        </div>
      </div>
      {photos.length > 0 && (
        <div className="slide-photos">
          {photos.map((p) => (
            <Photo key={p.id} src={p.photos[0]} radius={16} />
          ))}
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { Form, Link, useLoaderData, useLocation, useNavigate } from "react-router";
import { serverApi } from "../api/client";
import { ProductCard } from "../components/ItemCard";
import { Icon } from "../components/ui";
import { t } from "../i18n/ko";
import { dotDay, isoDay, lastDays, won } from "../lib/format";
import type { Route } from "./+types/products";

const PAGE = 24;
const MAX = 96;
const SORTS = ["new", "price_asc", "price_desc"] as const;
type Sort = (typeof SORTS)[number];

/** The search, filters and sort, read from the address so every result has a link. */
function readQuery(sp: URLSearchParams) {
  const num = (k: string) => {
    const v = sp.get(k);
    return v && /^\d+$/.test(v) ? Number(v) : undefined;
  };
  const day = (k: string) => {
    const v = sp.get(k);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
  };
  const sort = sp.get("sort");
  return {
    q: sp.get("q")?.trim() ?? "",
    min: num("min"),
    max: num("max"),
    from: day("from"),
    to: day("to"),
    inStock: sp.get("stock") === "1",
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as Sort) : "new",
    n: Math.min(MAX, Math.max(PAGE, num("n") ?? PAGE)),
  };
}
type Query = ReturnType<typeof readQuery>;

/** The address of a search with some fields changed; `undefined` drops a field. */
function href(q: Query, change: Partial<Query>): string {
  const next = { ...q, ...change };
  const sp = new URLSearchParams();
  if (next.q) sp.set("q", next.q);
  if (next.min != null) sp.set("min", String(next.min));
  if (next.max != null) sp.set("max", String(next.max));
  if (next.from) sp.set("from", next.from);
  if (next.to) sp.set("to", next.to);
  if (next.inStock) sp.set("stock", "1");
  if (next.sort !== "new") sp.set("sort", next.sort);
  if (next.n > PAGE) sp.set("n", String(next.n));
  const s = sp.toString();
  return "/products" + (s ? "?" + s : "");
}

export async function loader({ request }: Route.LoaderArgs) {
  const q = readQuery(new URL(request.url).searchParams);
  const data = await serverApi(request)
    .GET("/api/products", {
      params: {
        query: {
          q: q.q || undefined,
          min_price: q.min,
          max_price: q.max,
          from: q.from,
          to: q.to,
          in_stock: q.inStock || undefined,
          sort: q.sort,
          limit: q.n,
        },
      },
    })
    .then((r) => r.data ?? { items: [], total: 0 });
  return { q, ...data, today: isoDay(), now: Date.now() };
}

export function meta({ loaderData: d }: Route.MetaArgs) {
  return [{ title: `${d?.q.q ? `'${d.q.q}' — ` : ""}${t.search.title} — ${t.app.name}` }];
}

const priceLabel = (q: Query) => {
  const b = t.search.priceBuckets.find((b) => b.min === q.min && b.max === q.max);
  if (b) return b.label;
  if (q.min != null && q.max != null) return `${won(q.min)} ~ ${won(q.max)}`;
  return q.min != null ? `${won(q.min)} 이상` : q.max != null ? `${won(q.max)} 이하` : "";
};
const dateChip = (q: Query, today: string) => (q.to ? undefined : t.search.dateChips.find((c) => q.from === lastDays(c.days, Date.parse(today + "T12:00:00+09:00"))));
const dateLabel = (q: Query, today: string) => {
  const c = dateChip(q, today);
  if (c) return c.label;
  if (q.from && q.to) return `${dotDay(q.from)} ~ ${dotDay(q.to)}`;
  return q.from ? `${dotDay(q.from)} ~` : q.to ? `~ ${dotDay(q.to)}` : "";
};

/** 전체 상품 (boards G, H, H′): search, price and listing-date filters, sort. No banners. */
export default function Products() {
  const { q, items, total, today, now } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState(false);
  const priced = q.min != null || q.max != null;
  const dated = !!(q.from || q.to);
  const active = [
    priced && { key: "price", label: `${t.search.price} ${priceLabel(q)}`, to: href(q, { min: undefined, max: undefined }) },
    dated && { key: "date", label: `${t.search.date} ${dateLabel(q, today)}`, to: href(q, { from: undefined, to: undefined }) },
    q.inStock && { key: "stock", label: t.search.inStockTag, to: href(q, { inStock: false }) },
  ].filter(Boolean) as { key: string; label: string; to: string }[];

  return (
    <main className="wrap search-page">
      <section className="search-head">
        <h1 className="page-h">{t.search.title}</h1>
        <SearchBox q={q} />
      </section>

      <div className="filterbar m-only">
        <button type="button" className={"fpill" + (active.length ? " on-outline" : "")} onClick={() => setSheet(true)}>
          <Icon name="sliders" size={16} />
          {t.search.filterCount(active.length)}
        </button>
        <button type="button" className={"fpill" + (priced ? " on" : "")} onClick={() => setSheet(true)}>
          {priced ? priceLabel(q) : t.search.price}
          <Icon name="chevDown" size={16} />
        </button>
        <button type="button" className={"fpill" + (dated ? " on" : "")} onClick={() => setSheet(true)}>
          {dated ? dateLabel(q, today) : t.search.date}
          <Icon name="chevDown" size={16} />
        </button>
        <Link to={href(q, { inStock: !q.inStock })} className={"fpill" + (q.inStock ? " on" : "")} preventScrollReset>
          {t.search.inStockTag}
        </Link>
      </div>

      <div className="search-body">
        <aside className="filters-aside d-only" aria-label={t.search.filters}>
          <Filters q={q} today={today} autoApply />
        </aside>

        <section className="results" aria-label={t.search.results(total)}>
          <div className="res-head">
            <p className="res-count">
              {q.q && <b>&lsquo;{q.q}&rsquo;</b>}
              <span>{q.q || active.length ? t.search.results(total) : t.search.count(total)}</span>
            </p>
            <label className="sort">
              <span className="sr-only">{t.search.sort}</span>
              <select value={q.sort} onChange={(e) => navigate(href(q, { sort: e.target.value as Sort, n: PAGE }), { preventScrollReset: true })}>
                {SORTS.map((s) => (
                  <option key={s} value={s}>
                    {t.search.sorts[s]}
                  </option>
                ))}
              </select>
              <Icon name="chevDown" size={16} />
            </label>
          </div>
          {active.length > 0 && (
            <div className="active-tags d-only">
              {active.map((a) => (
                <Link key={a.key} to={a.to} className="ftag" aria-label={t.search.removeFilter(a.label)} preventScrollReset>
                  {a.label}
                  <Icon name="close" size={14} />
                </Link>
              ))}
            </div>
          )}
          {items.length === 0 ? (
            <div className="empty center-col">
              <p className="muted">{t.search.empty}</p>
              {active.length > 0 && (
                <Link to={href(q, { min: undefined, max: undefined, from: undefined, to: undefined, inStock: false })} className="btn btn-sec btn-sm">
                  {t.search.resetAll}
                </Link>
              )}
            </div>
          ) : (
            <div className="pgrid three" data-testid="products">
              {items.map((p) => (
                <ProductCard key={p.id} product={p} now={now} />
              ))}
            </div>
          )}
          {items.length < total && q.n < MAX && (
            <div className="more">
              <Link to={href(q, { n: q.n + PAGE })} className="btn btn-sec" preventScrollReset>
                {t.search.more}
              </Link>
            </div>
          )}
        </section>
      </div>

      {sheet && (
        <div className="sheet-wrap" role="dialog" aria-modal="true" aria-label={t.search.filters}>
          <button type="button" className="dim" aria-label={t.app.close} onClick={() => setSheet(false)} />
          <div className="sheet">
            <span className="grab" aria-hidden="true" />
            <div className="sh-head">
              <b>{t.search.filters}</b>
              <button type="button" className="icon-link" aria-label={t.app.close} onClick={() => setSheet(false)}>
                <Icon name="close" />
              </button>
            </div>
            <Filters q={q} today={today} total={total} onDone={() => setSheet(false)} />
          </div>
        </div>
      )}
    </main>
  );
}

const RECENT = "hg.recentSearches";

/** The search field; recent searches are kept on this device. */
function SearchBox({ q }: { q: Query }) {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
      const list = (Array.isArray(saved) ? saved : []).filter((s): s is string => typeof s === "string");
      const next = q.q ? [q.q, ...list.filter((s) => s !== q.q)].slice(0, 5) : list;
      setRecent(next.filter((s) => s !== q.q));
      if (q.q) localStorage.setItem(RECENT, JSON.stringify(next));
    } catch {
      // Storage can be off (private mode); recent searches are only a convenience.
    }
  }, [q.q]);
  return (
    <>
      <Form action="/products" className="searchbox" role="search">
        <Icon name="search" size={22} />
        <input key={q.q} name="q" type="search" defaultValue={q.q} placeholder={t.search.placeholder} aria-label={t.nav.search} enterKeyHint="search" />
        {/* A new search keeps the filters and the sort. */}
        {q.min != null && <input type="hidden" name="min" value={q.min} />}
        {q.max != null && <input type="hidden" name="max" value={q.max} />}
        {q.from && <input type="hidden" name="from" value={q.from} />}
        {q.to && <input type="hidden" name="to" value={q.to} />}
        {q.inStock && <input type="hidden" name="stock" value="1" />}
        {q.sort !== "new" && <input type="hidden" name="sort" value={q.sort} />}
        <button type="submit" className="btn btn-pri btn-sm">
          {t.search.submit}
        </button>
      </Form>
      {recent.length > 0 && (
        <div className="recent">
          <span className="muted">{t.search.recent}</span>
          {recent.map((s) => (
            <Link key={s} to={href(q, { q: s, n: PAGE })} className="chip chip-sm">
              {s}
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Price and listing-date filters and 품절 숨기기. The chips are links; the typed
 * ranges are a form. Beside the results (desktop) a typed range applies when
 * the field is left; in the sheet (phones) the bottom button applies it.
 */
function Filters({ q, today, autoApply, total, onDone }: { q: Query; today: string; autoApply?: boolean; total?: number; onDone?: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const navigate = useNavigate();
  const { search } = useLocation();
  const priced = q.min != null || q.max != null;
  const todayAt = Date.parse(today + "T12:00:00+09:00");
  const chip = dateChip(q, today);
  const apply = () => form.current?.requestSubmit();
  const blur = autoApply ? (e: React.FocusEvent<HTMLInputElement>) => e.target.value !== e.target.defaultValue && apply() : undefined;
  const clear = { min: undefined, max: undefined, from: undefined, to: undefined, inStock: false, n: PAGE };
  return (
    <Form
      ref={form}
      action="/products"
      className="filters"
      key={search}
      onSubmit={(e) => {
        // Same as the plain form, without empty fields in the address.
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const won = (k: string) => (/^\d+$/.test(String(f.get(k) ?? "")) ? Number(f.get(k)) : undefined);
        const day = (k: string) => String(f.get(k) ?? "") || undefined;
        navigate(href(q, { min: won("min"), max: won("max"), from: day("from"), to: day("to"), n: PAGE }), { preventScrollReset: true });
        onDone?.();
      }}
    >
      {q.q && <input type="hidden" name="q" value={q.q} />}
      {q.sort !== "new" && <input type="hidden" name="sort" value={q.sort} />}
      {q.inStock && <input type="hidden" name="stock" value="1" />}
      {autoApply && (
        <div className="f-head">
          <b>{t.search.filters}</b>
          <Link to={href(q, clear)} className="muted small" preventScrollReset>
            {t.search.reset}
          </Link>
        </div>
      )}

      <fieldset className="f-sec">
        <legend>{t.search.price}</legend>
        <div className="chips">
          <ChipLink to={href(q, { min: undefined, max: undefined, n: PAGE })} on={!priced}>
            {t.search.all}
          </ChipLink>
          {t.search.priceBuckets.map((b) => (
            <ChipLink key={b.label} to={href(q, { min: b.min, max: b.max, n: PAGE })} on={q.min === b.min && q.max === b.max}>
              {b.label}
            </ChipLink>
          ))}
        </div>
        <div className="range">
          <label className="rin">
            <span>₩</span>
            <input name="min" type="number" inputMode="numeric" min={0} step={1000} defaultValue={q.min} placeholder={t.search.minPrice} aria-label={t.search.minPrice} onBlur={blur} />
          </label>
          <span className="muted">~</span>
          <label className="rin">
            <span>₩</span>
            <input name="max" type="number" inputMode="numeric" min={0} step={1000} defaultValue={q.max} placeholder={t.search.maxPrice} aria-label={t.search.maxPrice} onBlur={blur} />
          </label>
        </div>
      </fieldset>

      <fieldset className="f-sec">
        <legend>
          {t.search.date} <span className="muted small">{t.search.dateHint}</span>
        </legend>
        <div className="chips">
          <ChipLink to={href(q, { from: undefined, to: undefined, n: PAGE })} on={!q.from && !q.to}>
            {t.search.all}
          </ChipLink>
          {t.search.dateChips.map((c) => (
            <ChipLink key={c.days} to={href(q, { from: lastDays(c.days, todayAt), to: undefined, n: PAGE })} on={chip === c}>
              {c.label}
            </ChipLink>
          ))}
        </div>
        <div className="range">
          <input className="rin" name="from" type="date" max={today} defaultValue={q.from} aria-label={t.search.fromDate} onChange={autoApply ? apply : undefined} />
          <span className="muted">~</span>
          <input className="rin" name="to" type="date" max={today} defaultValue={q.to} aria-label={t.search.toDate} onChange={autoApply ? apply : undefined} />
        </div>
      </fieldset>

      <Link to={href(q, { inStock: !q.inStock, n: PAGE })} className="f-check" role="checkbox" aria-checked={q.inStock} preventScrollReset>
        <span className={"cb" + (q.inStock ? " on" : "")}>{q.inStock && <Icon name="check" size={14} stroke={2.6} />}</span>
        {t.search.inStock}
      </Link>

      {autoApply ? (
        <button type="submit" className="sr-only">
          {t.search.apply}
        </button>
      ) : (
        <div className="f-actions">
          <Link to={href(q, clear)} className="btn btn-sec" preventScrollReset>
            {t.search.reset}
          </Link>
          <button type="submit" className="btn btn-pri grow">
            {total != null ? t.search.showResults(total) : t.search.apply}
          </button>
        </div>
      )}
    </Form>
  );
}

/** A filter chip: a link to the same search with one filter changed. */
function ChipLink({ to, on, children }: { to: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link to={to} className={"chip chip-sm" + (on ? " on" : "")} aria-current={on || undefined} preventScrollReset>
      {children}
    </Link>
  );
}

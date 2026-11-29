import { Form, Link, NavLink, Outlet, useLoaderData, useLocation, useMatches } from "react-router";
import { serverApi } from "../api/client";
import { Icon, LiveDot } from "../components/ui";
import { t } from "../i18n/ko";
import type { Route } from "./+types/layout";

/** Whether a stream is on air: the red dot on 라이브. */
export async function loader({ request }: Route.LoaderArgs) {
  const current = await serverApi(request)
    .GET("/api/shows/current")
    .then((r) => r.data?.show ?? null)
    .catch(() => null);
  return { onAir: current?.status === "live" };
}

/** Routes that set `handle = { buyBar: true }` put a fixed Buy bar where the tab bar would be (phones). */
type Handle = { buyBar?: boolean };

/**
 * The store's frame (boards A–J): the notice strip, the header with 라이브 ·
 * 전체 상품 · search · 마이, the footer, and on phones the bottom tab bar.
 */
export default function SiteLayout() {
  const { onAir } = useLoaderData<typeof loader>();
  const buyBar = useMatches().some((m) => (m.handle as Handle | undefined)?.buyBar);
  return (
    <div className={"site" + (buyBar ? " with-buybar" : " with-tabbar")}>
      <SiteHeader onAir={onAir} />
      <Outlet />
      <SiteFooter />
      {!buyBar && <TabBar onAir={onAir} />}
    </div>
  );
}

function SiteHeader({ onAir }: { onAir: boolean }) {
  // A fresh field on every page; 전체 상품 has its own search box with the current query.
  const { key } = useLocation();
  return (
    <header className="sh">
      <div className="notice">
        <span className="d-only">{t.chrome.notice}</span>
        <span className="m-only">{t.chrome.noticeShort}</span>
      </div>
      <div className="sh-main">
        <Link to="/" className="logo" aria-label={t.app.name}>
          {t.app.name}
        </Link>
        <nav className="sh-nav d-only" aria-label={t.nav.menu}>
          <NavLink to="/" end className="sh-link">
            {onAir && <LiveDot />}
            {t.nav.live}
          </NavLink>
          <NavLink to="/products" end className="sh-link">
            {t.nav.products}
          </NavLink>
        </nav>
        <Form action="/products" className="sh-search d-only" role="search">
          <Icon name="search" size={20} />
          <input key={key} name="q" type="search" placeholder={t.nav.searchPlaceholder} aria-label={t.nav.search} />
        </Form>
        <NavLink to="/my" className="sh-my d-only">
          <Icon name="user" size={24} />
          <span>{t.nav.my}</span>
        </NavLink>
        <Link to="/products" className="icon-link m-only" aria-label={t.nav.search}>
          <Icon name="search" />
        </Link>
      </div>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="sf">
      <div className="sf-in">
        <div className="sf-top">
          <div className="sf-brand">
            <span className="logo">{t.app.name}</span>
            <p>{t.chrome.blurb}</p>
          </div>
          <div className="sf-col">
            <b>{t.chrome.support}</b>
            {t.chrome.supportLines.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </div>
          <div className="sf-col">
            <b>{t.chrome.guide}</b>
            {t.chrome.guideLines.map((l) => (
              <span key={l}>{l}</span>
            ))}
            <a href="https://unipass.customs.go.kr/csp/persIndex.do" target="_blank" rel="noreferrer">
              {t.chrome.pcccWhat}
            </a>
          </div>
        </div>
        <div className="sf-legal">
          <div className="sf-terms">
            <span>{t.chrome.terms}</span>
            <b>{t.chrome.privacy}</b>
          </div>
          {t.chrome.biz.map((l) => (
            <p key={l}>{l}</p>
          ))}
          <p>{t.chrome.copyright}</p>
        </div>
      </div>
    </footer>
  );
}

/** Phones: 라이브 · 전체 상품 · 마이, fixed at the bottom. */
function TabBar({ onAir }: { onAir: boolean }) {
  return (
    <nav className="tabbar m-only" aria-label={t.nav.menu}>
      <NavLink to="/" end className="tab">
        <span className="tab-i">
          <Icon name="live" size={22} />
          {onAir && <LiveDot />}
        </span>
        {t.nav.live}
      </NavLink>
      <NavLink to="/products" end className="tab">
        <Icon name="grid" size={22} />
        {t.nav.products}
      </NavLink>
      <NavLink to="/my" className="tab">
        <Icon name="user" size={22} />
        {t.nav.my}
      </NavLink>
    </nav>
  );
}

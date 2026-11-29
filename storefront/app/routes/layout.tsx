import { Link, Outlet, useLoaderData, useLocation } from "react-router";
import { serverApi } from "../api/client";
import { Icon } from "../components/ui";
import { t } from "../i18n/ko";
import type { Route } from "./+types/layout";

/** Who is signed in, for the header. */
export async function loader({ request }: Route.LoaderArgs) {
  const me = await serverApi(request)
    .GET("/api/me")
    .then((r) => (r.response.ok ? (r.data ?? null) : null))
    .catch(() => null);
  return { me };
}

export default function SiteLayout() {
  const { me } = useLoaderData<typeof loader>();
  const here = useLocation().pathname;
  return (
    <>
      <header className="mh">
        <Link to="/" className="logo" aria-label={t.app.name}>
          {t.app.name}
        </Link>
        <nav className="mh-r" aria-label="메뉴">
          <Link to={me ? "/orders" : `/login?next=${encodeURIComponent(here)}`} className="icon-link" aria-label={me ? t.nav.myOrders : t.nav.login}>
            <Icon name={me ? "receipt" : "user"} />
          </Link>
        </nav>
      </header>
      <Outlet />
    </>
  );
}

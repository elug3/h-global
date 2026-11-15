import { Outlet, redirect, useLoaderData } from "react-router";
import { serverApi } from "../api/client";
import { AuthProvider } from "../auth";
import { t } from "../i18n/ko";
import type { Route } from "./+types/signed-in";

/** Who is signed in. A missing session sends the visitor to sign in and back. */
export async function loader({ request }: Route.LoaderArgs) {
  const api = serverApi(request);
  let res;
  try {
    res = await api.GET("/studio-api/auth/me");
  } catch {
    throw new Response(t.errors.network, { status: 503 });
  }
  if (res.response.status === 401) {
    const url = new URL(request.url);
    throw redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (!res.response.ok || !res.data) {
    throw new Response(t.errors.generic, { status: res.response.status || 500 });
  }
  return { staff: res.data };
}

export default function SignedIn() {
  const { staff } = useLoaderData<typeof loader>();
  return (
    <AuthProvider staff={staff}>
      <Outlet />
    </AuthProvider>
  );
}

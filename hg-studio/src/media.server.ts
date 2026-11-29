// hg-media, the live stream service (plan 5.5). Only this process talks to
// it, with HG_MEDIA_TOKEN; the browser goes through /media-api.
import { serverApi } from "./api/client";

const base = () => process.env.HG_MEDIA_URL ?? "http://localhost:8090";

/** A JSON error in hg-server's shape, so the browser shows the same messages. */
export function mediaError(status: number, code: string, message: string): Response {
  return Response.json({ error: code, message }, { status });
}

/** Calls hg-media's /v1/streams/{showId}{path}. Unreachable or not configured → 503 media_unavailable. */
export function media(showId: string, path: string, init: RequestInit = {}): Promise<Response> {
  return mediaV1(`/streams/${encodeURIComponent(showId)}${path}`, init);
}

/** Calls hg-media's /v1{path}. */
export async function mediaV1(path: string, init: RequestInit = {}): Promise<Response> {
  const token = process.env.HG_MEDIA_TOKEN ?? "";
  if (!token) return mediaError(503, "media_unavailable", "HG_MEDIA_TOKEN is not set");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  try {
    return await fetch(`${base()}/v1${path}`, { ...init, headers });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    console.error("hg-media unreachable", err instanceof Error ? err.message : err);
    return mediaError(503, "media_unavailable", "hg-media is unreachable");
  }
}

const rank: Record<string, number> = { cs: 1, manager: 2, owner: 3 };

/** An error response unless the signed-in staff member has at least role (checked with hg-server). */
export async function staff(request: Request, role: "cs" | "manager" = "cs"): Promise<Response | null> {
  let res;
  try {
    res = await serverApi(request).GET("/studio-api/auth/me");
  } catch {
    return mediaError(503, "network", "hg-server is unreachable");
  }
  if (res.response.status === 401 || !res.data) return mediaError(401, "not_signed_in", "sign in again");
  if ((rank[res.data.role] ?? 0) < rank[role]) return mediaError(403, "role_required", `${role} role required`);
  return null;
}

/** hg-media's answer, passed through: JSON, a JPEG or the MJPEG preview. */
export function pass(res: Response): Response {
  const headers = new Headers();
  for (const h of ["Content-Type", "Cache-Control", "X-Offset-Sec", "X-Accel-Buffering"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers });
}

import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { serverApi } from "../api/client";
import { media, mediaError, pass, staff } from "../media.server";

/**
 * /media-api/shows/:id[/frames[/:seq] | /preview]: the browser's door to
 * hg-media. The staff session and role are checked with hg-server first;
 * hg-media itself trusts this process only.
 */

export async function loader({ request, params }: LoaderFunctionArgs) {
  const id = params.id ?? "";
  const rest = params["*"] ?? "";
  const denied = await staff(request);
  if (denied) return denied;
  const url = new URL(request.url);
  if (rest === "") return pass(await media(id, ""));
  if (rest === "frames") return pass(await media(id, `/frames${url.search}`));
  if (/^frames\/\d+$/.test(rest)) return pass(await media(id, `/${rest}`));
  if (rest === "preview") return pass(await media(id, "/preview", { signal: request.signal }));
  return mediaError(404, "not_found", "no such media route");
}

/**
 * PUT {source: "youtube"} pulls the live show's own YouTube video (read from
 * hg-server). PUT {source: "prism"} takes PRISM's frames for the show; PRISM's
 * copy to YouTube follows PRISM's connection, not this.
 * optionally copying it to YouTube. DELETE stops the stream.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const denied = await staff(request);
  if (denied) return denied;
  const id = params.id ?? "";
  if ((params["*"] ?? "") !== "") return mediaError(404, "not_found", "no such media route");

  if (request.method === "DELETE") {
    const res = await media(id, "", { method: "DELETE" });
    return res.status === 404 ? new Response(null, { status: 204 }) : pass(res);
  }
  if (request.method !== "PUT") return mediaError(405, "method_not_allowed", "use PUT or DELETE");

  const body = (await request.json().catch(() => ({}))) as { source?: string };
  if (body.source !== "youtube" && body.source !== "prism") {
    return mediaError(422, "unsupported_source", "source must be youtube or prism");
  }
  const show = await serverApi(request)
    .GET("/studio-api/shows/{id}", { params: { path: { id } } })
    .catch(() => undefined);
  if (!show) return mediaError(503, "network", "hg-server is unreachable");
  if (!show.data) return Response.json(show.error ?? { error: "not_found" }, { status: show.response.status });
  if (show.data.status !== "live") return mediaError(409, "show_not_live", "the show is not live");
  let input;
  if (body.source === "prism") {
    input = { source: "prism" };
  } else {
    if (!show.data.youtube_video_id) return mediaError(422, "youtube_url_required", "the show has no YouTube link");
    input = { source: "youtube", youtube_video_id: show.data.youtube_video_id };
  }
  return pass(
    await media(id, "", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

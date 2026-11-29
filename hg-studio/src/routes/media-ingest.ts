import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { mediaError, mediaV1, pass, staff } from "../media.server";

/**
 * /media-api/ingest: PRISM's RTMP destination, for whoever sets up PRISM
 * (managers, like stream setup). GET says whether a stream key exists and
 * whether PRISM is sending, never the key. POST /media-api/ingest/key makes a
 * new key, replacing the old one, and returns it: the only time it is shown.
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const denied = await staff(request, "manager");
  if (denied) return denied;
  if ((params["*"] ?? "") !== "") return mediaError(404, "not_found", "no such media route");
  return pass(await mediaV1("/ingest"));
}

export async function action({ request, params }: ActionFunctionArgs) {
  const denied = await staff(request, "manager");
  if (denied) return denied;
  if ((params["*"] ?? "") !== "key") return mediaError(404, "not_found", "no such media route");
  if (request.method !== "POST") return mediaError(405, "method_not_allowed", "use POST");
  return pass(await mediaV1("/ingest/key", { method: "POST" }));
}

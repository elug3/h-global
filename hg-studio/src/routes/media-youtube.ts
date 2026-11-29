import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { mediaError, mediaV1, pass, staff } from "../media.server";

/**
 * /media-api/youtube-key: the channel's YouTube stream key, which hg-media uses
 * to send PRISM's broadcast on to YouTube. Managers only. GET shows whether it
 * is saved and its last four characters; PUT {stream_key} saves it; DELETE
 * removes it. The key never comes back to the browser.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const denied = await staff(request, "manager");
  if (denied) return denied;
  return pass(await mediaV1("/youtube-key"));
}

export async function action({ request }: ActionFunctionArgs) {
  const denied = await staff(request, "manager");
  if (denied) return denied;
  if (request.method === "DELETE") return pass(await mediaV1("/youtube-key", { method: "DELETE" }));
  if (request.method !== "PUT") return mediaError(405, "method_not_allowed", "use PUT or DELETE");
  return pass(
    await mediaV1("/youtube-key", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: await request.text(),
    }),
  );
}

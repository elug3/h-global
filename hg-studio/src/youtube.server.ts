// YouTube Data API lookup for the channel's current live video.
// Imported only from the /live loader. The API key never goes to the browser.

export type YouTubeLive = {
  videoId: string;
  title: string;
  thumbnail: string;
};

/**
 * What the lookup found. Besides "live" and "offline", the others say why
 * there is no answer, so the page does not claim nothing is on air.
 */
export type YouTubeCheck =
  | { status: "live"; video: YouTubeLive }
  | { status: "offline" }
  | { status: "noKey" }
  | { status: "noHandle" }
  | { status: "noChannel" }
  | { status: "failed" };

const ttlMs = 30_000;
const cache = new Map<string, { at: number; check: YouTubeCheck }>();
const inflight = new Map<string, Promise<YouTubeCheck>>();

/** The channel's live video, or why there is none. Failures are logged and not cached. */
export function currentLive(): Promise<YouTubeCheck> {
  const key = process.env.HG_YOUTUBE_API_KEY ?? "";
  const handle = process.env.HG_YOUTUBE_CHANNEL_HANDLE ?? "";
  if (!key) return Promise.resolve({ status: "noKey" });
  if (!handle) return Promise.resolve({ status: "noHandle" });

  const hit = cache.get(handle);
  if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit.check);

  const running = inflight.get(handle);
  if (running) return running;

  const task = lookup(handle, key)
    .then((check) => {
      cache.set(handle, { at: Date.now(), check });
      return check;
    })
    .catch((err: unknown): YouTubeCheck => {
      console.error("youtube live lookup failed", err instanceof Error ? err.message : err);
      return { status: "failed" };
    })
    .finally(() => {
      inflight.delete(handle);
    });
  inflight.set(handle, task);
  return task;
}

type Thumb = { url?: string };
type YouTubeBody = {
  items?: {
    id?: string | { videoId?: string };
    snippet?: { title?: string; thumbnails?: { high?: Thumb; medium?: Thumb; default?: Thumb } };
  }[];
};

async function lookup(handle: string, key: string): Promise<YouTubeCheck> {
  const channel = await getJson(
    "https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=" +
      encodeURIComponent(handle) +
      "&key=" +
      encodeURIComponent(key),
  );
  const channelId = stringId(channel.items?.[0]?.id);
  if (!channelId) return { status: "noChannel" };

  const found = await getJson(
    "https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=" +
      encodeURIComponent(channelId) +
      "&eventType=live&type=video&maxResults=1&key=" +
      encodeURIComponent(key),
  );
  const item = found.items?.[0];
  const videoId = stringId(item?.id);
  const title = item?.snippet?.title;
  if (!videoId || !title) return { status: "offline" };
  const thumbs = item.snippet?.thumbnails;
  return {
    status: "live",
    video: {
      videoId,
      title,
      thumbnail: thumbs?.high?.url || thumbs?.medium?.url || thumbs?.default?.url || "",
    },
  };
}

function stringId(id: string | { videoId?: string } | undefined): string {
  if (typeof id === "string") return id;
  return id?.videoId ?? "";
}

async function getJson(url: string): Promise<YouTubeBody> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube HTTP ${res.status}`);
  return (await res.json()) as YouTubeBody;
}

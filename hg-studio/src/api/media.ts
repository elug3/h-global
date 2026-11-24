import { ApiError, upload, type Capture } from "./client";
import { t } from "../i18n/ko";

/** The live stream in hg-media (plan 5.5), reached through Studio's /media-api. */
export type MediaStatus = {
  show_id: string;
  source: "youtube" | "prism";
  youtube_video_id?: string;
  state: "starting" | "receiving" | "retrying" | "waiting" | "ended";
  receiving: boolean;
  started_at: string;
  last_frame_at: string | null;
  frames_buffered: number;
  delay_sec: number | null;
  restarts: number;
  last_error: string;
  /** PRISM only: the copy of PRISM's broadcast to YouTube, which runs whenever PRISM is connected. */
  youtube_copy: {
    configured: boolean;
    enabled: boolean;
    running: boolean;
    restarts: number;
    dropped_chunks: number;
    last_error: string;
  } | null;
};

/** PRISM's custom RTMP destination, the same for every show. The key itself is never sent again. */
export type MediaIngest = {
  server: string;
  has_key: boolean;
  key_created_at: string | null;
  youtube_key_set: boolean;
  connected: boolean;
};

/** A new stream key: shown once. */
export type MediaKey = { server: string; stream_key: string; url: string; created_at: string };

export type MediaFrame = { seq: number; at: string; offset_sec: number | null };

const base = (showId: string) => `/media-api/shows/${showId}`;

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "same-origin", ...init });
  } catch {
    throw new ApiError("network", 0, t.errors.network);
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? "generic", res.status, body.message);
  return body as T;
}

/** The show's stream, or null when hg-media is not running one for it. */
export async function mediaStatus(showId: string): Promise<MediaStatus | null> {
  try {
    return await json<MediaStatus>(base(showId));
  } catch (e) {
    if (e instanceof ApiError && e.code === "stream_not_found") return null;
    throw e;
  }
}

export function startYouTube(showId: string): Promise<MediaStatus> {
  return json(base(showId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "youtube" }),
  });
}

/** Takes PRISM's frames for the show. PRISM's copy to YouTube runs regardless. */
export function startPrism(showId: string): Promise<MediaStatus> {
  return json(base(showId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "prism" }),
  });
}

export function mediaIngest(): Promise<MediaIngest> {
  return json("/media-api/ingest");
}

/** Replaces the stream key; PRISM must then use the new one. */
export function newMediaKey(): Promise<MediaKey> {
  return json("/media-api/ingest/key", { method: "POST" });
}

export function stopMedia(showId: string): Promise<void> {
  return json(base(showId), { method: "DELETE" });
}

export async function mediaFrames(showId: string, limit: number): Promise<MediaFrame[]> {
  return (await json<{ items: MediaFrame[] }>(`${base(showId)}/frames?limit=${limit}`)).items;
}

export const mediaFrameURL = (showId: string, seq: number) => `${base(showId)}/frames/${seq}`;
export const mediaPreviewURL = (showId: string) => `${base(showId)}/preview`;

/** Saves a buffered frame in hg-server as a capture, with its place in the broadcast. */
export async function captureMediaFrame(showId: string, f: MediaFrame): Promise<Capture> {
  let res: Response;
  try {
    res = await fetch(mediaFrameURL(showId, f.seq), { credentials: "same-origin" });
  } catch {
    throw new ApiError("network", 0, t.errors.network);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error ?? "generic", res.status, body.message);
  }
  const query = f.offset_sec !== null ? `?offset_sec=${f.offset_sec}` : "";
  return upload<Capture>(`/studio-api/shows/${showId}/captures${query}`, await res.blob());
}

/** The channel's YouTube stream key, as Studio may see it: never the key itself. */
export type YouTubeKeyInfo = { set: boolean; hint: string; saved_at: string | null };

export function youtubeKey(): Promise<YouTubeKeyInfo> {
  return json("/media-api/youtube-key");
}

export function saveYouTubeKey(streamKey: string): Promise<YouTubeKeyInfo> {
  return json("/media-api/youtube-key", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stream_key: streamKey }),
  });
}

export function deleteYouTubeKey(): Promise<void> {
  return json("/media-api/youtube-key", { method: "DELETE" });
}

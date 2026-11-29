# Instruction: YouTube live card on Studio `/live`

Do this only after `docs/instructions/hg-studio-react-router.md` is done. Studio must already render with React Router SSR.

When hg-server has no show in progress, Studio’s server looks up the configured YouTube channel’s current live video and shows its title, thumbnail, and a **방송 시작** button. One click creates the show and starts it. hg-server does not learn whether YouTube is live. It only stores the show the button creates, through the APIs that already exist.

## Roles

- **Studio SSR process** holds the YouTube API key and the channel handle. The `/live` loader calls YouTube and returns plain data: video id, title, thumbnail URL. If the key or handle is missing, if the channel is not live, or if YouTube fails, the loader returns “no live video” and the page works as it does today.
- **The browser** renders that card and, on the button, calls hg-server. It never sees the API key and never calls `googleapis.com`.
- **hg-server** is unchanged. No new route, env var, or YouTube status field. A show is live only after `POST /studio-api/shows/{id}/start`, which is what staff already do.

## When the card appears

On `/live`, keep the current rule that only one hg-server show matters:

1. If hg-server has a show with `status=live`, show that show and its products. Do not call YouTube.
2. If there is no live show but there is a `draft` or `scheduled` show, keep today’s single “시작할 방송” card (one **방송 준비**, one **방송 시작**). Do not create a second show from YouTube. When that prepared show’s `youtube_video_id` is empty and YouTube has a live video, **방송 시작** saves that video id on the show and then starts it. A show that already has a video id keeps its id.
3. If hg-server has neither, and YouTube has a live video, replace the empty “새 방송 만들기” form with the YouTube card. The manual form stays available under the card so staff can still start a show that is not this live video.
4. If YouTube has nothing live, or the lookup is skipped or fails, keep today’s empty state and the create form. A YouTube failure is a server log line, not a banner that blocks creating a show.

The client poll that refreshes hg-server’s live show must not call YouTube. YouTube is queried only when the `/live` loader runs.

## YouTube call

Implement it in a server-only module (a `.server.ts` file imported only from the loader).

Environment, both optional:

| Variable | Meaning |
|---|---|
| `HG_YOUTUBE_API_KEY` | Data API v3 key. Unset means skip the lookup. |
| `HG_YOUTUBE_CHANNEL_HANDLE` | Channel handle without `@`. Unset means skip the lookup. |

Lookup, in order:

1. `GET https://www.googleapis.com/youtube/v3/channels?part=id&forHandle={handle}&key={key}`
2. `GET https://www.googleapis.com/youtube/v3/search?part=snippet&channelId={id}&eventType=live&type=video&maxResults=1&key={key}`

Use `items[0].id.videoId`, `snippet.title`, and `snippet.thumbnails.high.url` (fall back to `medium`, then `default`). An empty `items` array means the channel is not live. Cache a successful or empty result in the Studio process for 30 seconds, keyed by the handle. `search.list` costs 100 quota units; do not call it per keystroke, per product action, or on the five-second hg-server poll.

This is the official Data API. Do not scrape `youtube.com/@handle/live`.

## The button

The card shows the thumbnail (`alt` is the title), the title, and the existing label **방송 시작** (`t.setup.start`). Add one Korean line in `src/i18n/ko.ts`: “유튜브에서 진행 중인 방송입니다.” No other new copy unless a control has no accessible name.

**방송 시작** on this card:

1. `POST /studio-api/shows` with `title` set to the YouTube title and `youtube_url` set to the video id. Leave `display_days_after` unset so hg-server keeps its default of 3. Leave host and schedule empty.
2. `POST /studio-api/shows/{id}/start`.
3. On success, navigate to `/shows/{id}/live` so staff can list No.1. Returning to `/live` later shows that show as the current broadcast.
4. If start fails, `DELETE /studio-api/shows/{id}` for the show just created, and show the error on the card. A failed start must not leave a draft that hides this card on the next visit.
5. Confirm with the existing `t.setup.startConfirm` before the two requests.

**방송 시작** on an existing draft that has no video id sends `PATCH /studio-api/shows/{id}` with `youtube_url` first, then the existing start request. Do not delete that show if start fails; staff already prepared it.

Creating and starting still require the same roles as today (`manager` to create, `cs` to start). The card is visible to anyone who can open `/live`. Hide the button when the signed-in role cannot start.

## Out of scope

- Viewer counts, `videos.list`, or polling YouTube while a show is live.
- Changing the relay, OBS ingest, or the live console.
- Storing the thumbnail in hg-server. The image URL is YouTube’s CDN address and is only shown on this card.
- Any hg-server change, including a proxy route for this lookup.

## Done when

- With the two env vars unset, `/live` matches today’s behavior and `npm run test:e2e` still passes.
- With a key and a handle, and no hg-server show in `live`, `draft`, or `scheduled`, a channel that is live renders the title, thumbnail, and **방송 시작**. The button creates one show with that title and video id, starts it, and opens the live console. The API key is absent from the browser bundle and from the document HTML.
- A channel that is not live, and a failed YouTube response, still show the create form.
- A prepared draft is not replaced by a second show. If that draft has no video id, starting it attaches the live video id.
- Two staff opening `/live` inside the cache window do not cause two `search.list` calls.

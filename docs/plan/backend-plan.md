# H-Global Backend Plan (draft v9)

> Status: 2026-11-19. Phase 1 core of hg-server is built (see "Implementation status" below and
> [hg-server/README.md](../../hg-server/README.md)). Covers hg-server and how storefront and hg-studio
> connect to it.
> Builds on: the live commerce plan (`docs/plan/livestream-commerce-plan.md` on branch
> `claude/h-global-livestream-plan-tj066k`) and the UI design draft in Figma
> ([H-Global UI — Design draft](https://www.figma.com/design/vNXgKEBXrTOleCbgKOqD4G)).
>
> v2: H-Global is **its own service, separate from Dupli1**, built as a **monolith**. Products are
> created on the spot during a stream; nothing has to be prepared in advance. v1 (built on Dupli1's
> microservices) is replaced.
> v3: the system is **three programs**: `hg-server`, `storefront` and `hg-studio` (section 3).
> v4: the broadcast goes **through hg-server's media relay to YouTube**, so frames reach the agent
> and the CS rep before YouTube (5.5, 5.6).
> v7: decisions D1, D2 (on hold), D3 (email only for now) and D7 recorded; sign-in (7.1) and hosting (7.2) added.
> v5: the agent runs as its own process, **hg-agent** (`hg-server --agent`), which perceives;
> hg-server keeps every decision (5.6).
> v8: **OBS is optional** (D9). hg-server keeps the product list the same whatever the source;
> hg-studio and hg-agent list products from **three sources: manual, OBS stream and video**
> (yt-dlp or an uploaded recording), also after the stream (D11, 5.8).
> v9: the broadcast runs from **PRISM Live Studio straight to YouTube**, and the live stream moves
> **out of hg-server into its own program, hg-media** (D9, D12, 5.5). hg-media takes frames from a
> YouTube pull or from PRISM's RTMP output (always copying it on to YouTube, from 2026-11-24); hg-server only
> stores the captures. This replaces
> v4's relay in the broadcast path.

## Implementation status (2026-11-19)

hg-server's Phase 1 core is in [`hg-server/`](../../hg-server/README.md), with the HTTP contract in
[`api/openapi.yaml`](../../api/openapi.yaml).

**Built:** accounts and staff roles; spontaneous products with options, variants, stock, holds and
media; shows, captures (uploaded or from the relay), one-transaction quick listing, pinning,
sold out, keep listed and auto-hide; the viewer feed (SSE with replay); broadcast links and recaps;
checkout with 10-minute holds and the customs code; the order lifecycle through inspection, customs
check, shipping and delivery, with cancel and refund; the payment provider interface with a fake
provider, verified and idempotent webhooks, and automatic refund of late payments; the staff order
feed; the four jobs.

**Differences from this plan:**

- **PostgreSQL 18** is the database. IDs are UUIDv7 (PostgreSQL 18's `uuidv7()` as column
  default), and available stock is a virtual generated column.
- **Tests run against a real PostgreSQL 18** instead of in-memory stores (rule 5 in 3.2).
- Each module's SQL lives in its `postgres.go`, used directly by its service; interfaces exist only
  where an import cycle or an outside system needs one (`payment.OrderHook`, `payment.Provider`,
  `storage.Storage`).
- Stock and sold-out changes reach viewers as `live.item_updated` (5.3). There is no separate
  `stock_changed` event.
- `GET /api/shows/{id}` reads from the database; the in-memory snapshot (5.3) is not built yet.
- Staff watch a show at `/studio-api/shows/{id}/events` and orders at `/studio-api/orders/events`.
- Jobs run one at a time from one scheduler (running them in parallel could exhaust the connection
  pool).

**Broadcast relay prototype (2026-11-07):** built with ffmpeg instead of a separate media server,
with an MJPEG preview instead of WebRTC. Frames reach hg-server about 0.5 s after the camera in
local tests; see [docs/prototype/relay.md](../prototype/relay.md) for results, differences from
5.5 and how to measure on H-Global's server.

**hg-studio (2026-11-07):** built in Korean ([hg-studio/README.md](../../hg-studio/README.md)):
sign-in, stream setup, the live console, orders (list, detail, inspection to delivery, cancel and
refund), products (list, editing, photos, inspection media, stock per option), the after-stream
screen (sales, keep listed, sale period, completion list, KakaoTalk recap text) and staff
management. Tested end to end in a browser against hg-server and the relay. For these screens
hg-server gained order search, order counts per status and sales per stream (5.7).

**storefront (2026-11-08):** built in Korean ([storefront/README.md](../../storefront/README.md)),
server-rendered with React Router: home (live banner, optional next-stream card), live page with
live updates and the product sheet, recap, product page with share tags, email sign-in, checkout
with the hold timer, postcode search and customs code, a test payment page for the fake provider,
payment result and virtual account, my orders and order detail. **Changed 2026-11-24: the
storefront shows products only.** The live page, recap, live banner, next-stream card, past streams
and the product page's "shown in" stream links were removed; home is the list of products on sale.
Viewers watch on YouTube. **Redesign 2026-11-29 (Figma boards A–J):** the 라이브 tab (`/`) has
banners (the red LIVE banner with the item on air and Buy now) and the stream's items;
전체 상품 (`/products`) has search, price and listing-date filters and sort, which `GET /api/products`
now takes (`min_price`, `max_price`, `from`, `to`, `in_stock`, `sort`, and `total` in the answer;
products carry `created_at`); 마이 (`/my`) shows my info and orders. No cart. Tested end to end in a browser from
listing on air to receipt. hg-server gained `GET /api/orders/{id}/payment` (the virtual account
again).

**Deleting a show (2026-11-08):** `DELETE /studio-api/shows/{id}?products=keep|delete` (manager).
A live show cannot be deleted. The show, its items and captures go; orders stay. Studio has
**방송 삭제** on stream setup (draft or scheduled) and **방송 기록 삭제** on the after-stream
screen (ended), which asks whether to keep or delete the products (5.7).

**Listing after the stream (2026-11-08):** an ended show takes screenshots with the time in the
recording (`POST /studio-api/shows/{id}/captures?offset_sec=`) and quick listing; numbers
continue, and each item is on sale for `display_days_after` days from its listing. Studio's
**방송 후 상품 등록** (`/shows/:id/list`) embeds the YouTube video (5.8).

**The video source (2026-11-08):** after the stream, hg-server downloads the show's recording
with yt-dlp (or takes an uploaded MP4) and makes one frame a second; in 방송 후 상품 등록, Space
captures the frame at the YouTube player's time (5.8).

**Plan change (2026-11-19):** the live stream moves to **hg-media** (D9, D12, 5.5). Built:
hg-media's YouTube pull, PRISM's RTMP input with one fixed key and an always-on listener and the automatic copy to YouTube,
and the **PRISM | YouTube** switch in the live console. Still to do: removing the SRT relay
(`internal/relay`, its routes and `HG_RELAY_*`) from hg-server.

**Not built yet:** removing the SRT relay from hg-server (5.5), the YouTube Data API viewer count, hg-agent (5.6),
notifications, a real payment provider (D2), Kakao sign-in (D3), saved addresses on the account
(kept on the device for now), cart, reviews, 1:1 chat, the internal API, the recap share image
(5.7), and editing a product's options after it is created.

## 1. Summary

H-Global is three programs:

| Program | What it is | Who uses it |
|---|---|---|
| **hg-server** | The Go monolith: all business rules, one PostgreSQL database, one object-storage bucket, background jobs. The only program that touches the database. | storefront and hg-studio, through its HTTP API |
| **storefront** | The customer website: 라이브 (banners and the stream's items), 전체 상품 (search and filters), product page, checkout, 마이, 1:1 chat. No broadcast pages; viewers watch on YouTube. Mobile first. | Buyers |
| **hg-studio** | The staff web app, shown to users as **H-Global Studio**: stream setup, live console, quick listing, orders, chat inbox. Desktop only. | Host, CS reps, managers |

hg-server also runs its background jobs (hold expiry, unpaid-order cancel, auto-hide after a stream,
YouTube polling) in the same process.

Two supporting processes run beside the three programs:

- **hg-media** (D12) takes the live stream: it pulls the show's YouTube live, or receives
  PRISM's RTMP output (always copying it on to YouTube), and keeps the last minute of frames for the staff preview and capture
  (5.5). It is its own program and container; hg-server does not know whether a stream is running.
- **hg-agent** watches the frames and drafts listing proposals (5.6). It is hg-server's own code
  and image started in a different mode (`hg-server --agent`). It never touches the database.

Products reach the list from **three sources**: manual (a screenshot or photo), the live stream
through hg-media, and the show's video (yt-dlp or an uploaded recording). hg-server treats them
the same; only where the frame comes from differs (5.8).

The main difference from Dupli1 is the product model. **Dupli1 needs brands, styles, colors, sizes
and SKU codes prepared before a product can exist. H-Global creates a product from a captured frame
and a price.** Options such as color and size are typed or picked from recently used values at
listing time, and everything else can be filled in after the stream.

```
   storefront ───────┐                     ┌─────── hg-studio
  (customer web)     │ /api  REST + SSE    │ /studio-api  REST + SSE
                     │                     │   (H-Global Studio, staff web)
              ┌──────▼─────────────────────▼──────┐
              │        hg-server (one binary)     │
              │ ┌───────┐ ┌───────┐ ┌──────────┐  │
              │ │catalog│ │ live  │ │ checkout │  │     YouTube Data API
              │ └───────┘ └───────┘ └──────────┘  │ ──▶ (viewer count)
              │ ┌───────┐ ┌───────┐ ┌──────────┐  │
              │ │ order │ │payment│ │ support  │  │ ──▶ Payment provider
              │ └───────┘ └───────┘ └──────────┘  │     (card, virtual account)
              │ ┌───────┐ ┌───────┐ ┌──────────┐  │
              │ │account│ │ jobs  │ │  notify  │  │ ──▶ Email / Telegram / Kakao
              │ └───────┘ └───────┘ └──────────┘  │
              │  platform: http · auth · sse hub · jobs · events
              └──────┬──────────────────────┬─────┘
                     ▼                      ▼
                PostgreSQL            Object storage (S3-compatible)
              (+ pgvector, Phase 2)   photos, captures, inspection videos
```

### Why a monolith fits

- **Publishing a live item is one database transaction.** The product, its options, its variants,
  their stock, the numbered stream item and the viewer event commit together or not at all. With
  separate services the same step needed a multi-call saga with retries.
- **One thing to deploy and back up.** The team runs one binary and one database.
- **The load is small for one process.** 1–2k viewers on a live feed, a few staff, bursts of orders
  when an item is shown on air.
- **Modules keep it splittable.** Each module owns its tables and is reached only through its
  service interface (section 3). If one part ever needs to scale alone, it can be cut out along that
  line.

## 2. Decisions to make first

The recommendation is in the second column.

| # | Question | Recommendation | Why it matters |
|---|---|---|---|
| D1 | Where are customers, and in what currency do they pay? | **Decided 2026-11-07: buyers are in Korea and pay in won (KRW).** | Korean addresses with postcode search, Korean phone numbers, and the personal customs code (PCCC) for goods bought abroad. The Figma checkout's US address must change. |
| D2 | Payment provider | **On hold until the business operator's permit is granted.** hg-server keeps the fake provider behind `payment.Provider`. When the permit arrives, choose a Korean PG with card and virtual-account (가상계좌) payments and a deposit webhook; the adapter is about a week of work. | Real sales cannot start before this. A virtual account per order removes the manual deposit checking from the meeting, and the merchant name keeps the owner's name off payments. |
| D3 | How customers sign in | **Decided 2026-11-07: email only for now** (built). Kakao login and phone number (SMS code) come later, probably after the business permit (7.1). Browsing needs no account; checkout does. | Email works without any outside service. Kakao and SMS both need provider accounts, and SMS sender registration and Kakao's phone-number access need business registration. |
| D4 | When is a one-of-a-kind item held for the buyer? | **At "Buy now" / start of checkout, for 10 minutes.** | Two viewers will press Buy on the same bag in the same second. Holding at Buy now means the one who gets it can finish the address and customs steps without losing it. The Figma checkout already shows this timer. |
| D5 | Quantity unknown on location | **Stock mode "until sold out"**: no count, sellable until the CS rep marks it sold out. Ask for a count whenever one is known. | It's our own model, so no fake ceiling is needed. The risk is overselling; the console shows orders arrive per item so the CS rep can stop in time. |
| D6 | Days on sale after a stream | **Setting per stream, default 3.** Items are hidden, not deleted, and can be kept permanently. | From the meeting; the number of days was not decided. |
| D7 | Hosting | **Decided 2026-11-07: H-Global's own server.** Docker Compose on that machine: the apps, hg-server, hg-media, PostgreSQL 18, and a TLS proxy (7.2). Files on local disk, backed up off the machine. | Needs the server's details (7.2) before the first deployment. With PRISM going straight to YouTube, the server only downloads the stream (5.5). |
| D8 | Web stack for storefront and hg-studio | **TypeScript + React Router**, the stack Dupli1's web apps already use: storefront server-rendered, hg-studio as a single-page app. | The team already knows it. The storefront needs server rendering so product and recap links show a title, price and photo when shared on KakaoTalk; hg-studio sits behind a login and needs none. |
| D9 | How the broadcast reaches YouTube | **Decided 2026-11-19: PRISM Live Studio streams straight to YouTube when it can.** Frames for listing come from hg-media (5.5): PRISM's second output over RTMP, or a pull of the YouTube live. If PRISM cannot send to two destinations at once, it sends only to hg-media, which copies the stream unchanged to YouTube. **Updated 2026-11-24: a broadcast that comes in through PRISM always goes on to YouTube.** The copy follows PRISM's connection (no switch, no show, no console), with the channel's YouTube stream key saved once in 방송 준비. Replaces the 2026-11-08 decision, where OBS streamed through hg-server's relay to YouTube. | Straight to YouTube: if hg-media or the server fails, the broadcast continues and staff capture by hand. Through hg-media's copy: the broadcast stops with the server, so PRISM keeps a second profile that streams straight to YouTube. The YouTube pull is 5–20 s behind; PRISM's RTMP output is about 1–2 s behind at full quality. |
| D10 | May the agent publish by itself? | **No. It prepares a listing; a CS rep approves it with one tap** (5.6). Revisit after measuring accuracy. | A misheard price is a money error. Approval still cuts the rep's work from about 60 seconds to a few seconds per item. |
| D11 | Where listings come from | **Decided 2026-11-08: three sources, one product list.** Manual, live stream (hg-media) and video (yt-dlp from the show's YouTube link, or the recording uploaded as a file). hg-server keeps one listing path for all of them; hg-studio and hg-agent pick the source (5.8). | Streams without hg-media, and products missed on air, can still be listed with a number and a replay link. |
| D12 | Where the live stream is handled | **Decided 2026-11-19: in hg-media, a separate program** (Go, its own container), not in hg-server or hg-studio. hg-media owns the stream input, the frame buffer, the preview and the stream's status. hg-studio's server talks to it after checking the staff session; captures reach hg-server through the normal capture upload. | hg-server keeps business rules only and never waits on video. hg-studio is redeployed and reloaded often, and a running stream must survive that. hg-media can restart without touching the shop. |

## 3. Programs and code layout

### 3.1 Repository layout

All three programs live in this repository, so a feature that touches the API and both apps is one
pull request.

```
h-global/
  hg-server/            # Go module: the monolith
  storefront/           # customer web app (TypeScript, React Router, server-rendered)
  hg-studio/            # staff web app (TypeScript, React Router, server-rendered)
  hg-media/             # Go: the live stream (PRISM RTMP, YouTube pull), frames, preview, copy to YouTube
  api/openapi.yaml      # the HTTP contract between hg-server and the two apps
  deploy/               # docker-compose, reverse proxy config, environment examples
  docs/
```

`api/openapi.yaml` is the single source of the API. hg-server's handlers are checked against it in
tests, and both apps generate their TypeScript client from it, so a changed field breaks the build
instead of breaking the page.

### 3.2 hg-server layout

Inside `hg-server/`:

```
cmd/hg-server/main.go      # one binary, three modes: --http, --jobs (default: both), --agent
internal/
  platform/                # shared plumbing, no business rules
    config/  db/  httpx/  auth/  sse/  jobs/  events/  storage/  ids/  clock/
  account/                 # customers, staff, roles, sessions, addresses (incl. customs number)
  catalog/                 # products, option values, variants, stock, product media, search
  live/                    # shows, numbered show items, captures, YouTube, quick listing
  checkout/                # cart, holds, checkout
  order/                   # order lifecycle, inspection, customs, shipping, cancel/refund
  payment/                 # provider adapter, payment records, webhooks, refunds
  support/                 # 1:1 chat between a customer and staff
  notify/                  # email, Telegram (ops), Kakao (later)
  agent/                   # hg-agent only: frame sampling, model calls, speech-to-text, matching;
                           # talks to hg-server through internalclient/, never imports other modules
  internalclient/          # typed client for /internal-api, used by agent/
migrations/                # SQL migrations, applied on startup
```

Each module has the same small set of files: `model.go` (types and rules), `service.go` (use
cases), `store.go` (the repository interface), `postgres.go` (its implementation), `http.go`
(handlers), plus tests.

Rules that keep the monolith tidy:

1. **A module owns its tables.** Other modules call its service, never its tables directly.
2. **Business rules live in `model.go` and `service.go`.** Handlers validate input and call the
   service; `postgres.go` only reads and writes.
3. **Cross-module work shares one transaction** through `platform/db.Tx` (unit of work). That is the
   reason for building a monolith, so use it: quick listing and checkout are single transactions.
4. **Modules announce changes as events** (`platform/events`): written to an `events` table in the
   same transaction, delivered to in-process subscribers and the live feed after commit.
5. **Services are tested against a real PostgreSQL 18**, one fresh schema per test
   (`HG_TEST_DATABASE_URL`); fakes are used only for things outside the database (payment provider,
   file storage).

### 3.3 How the programs talk

hg-server exposes **one API surface per caller**, so a customer session can never reach a staff
route even by mistake:

| Surface | Used by | Session | Contents |
|---|---|---|---|
| `/api/…` | storefront | customer cookie `hg_session` | shows, products, cart, checkout, orders, account, chat, SSE feeds |
| `/studio-api/…` | hg-studio | staff cookie `hg_staff_session` + role check | stream setup, live console, quick listing, catalog editing, orders, refunds, chat inbox, staff SSE |
| `/hooks/…` | payment provider | signature check | payment and deposit webhooks |
| `/internal-api/…` | hg-agent | service token, private network only | frames, detections, drafts, similar products, agent heartbeat (5.6) |

- **No tokens in the browser.** Each app serves its pages and **proxies its own API path to
  hg-server** on the same origin (storefront `/api/*`, hg-studio `/studio-api/*`). Cookies stay
  first-party and HttpOnly, and no cross-origin (CORS) setup is needed.
- **SSE goes through the same proxy.** The app's proxy must pass `text/event-stream` through without
  buffering.
- **storefront renders on the server** for the 라이브, 전체 상품 and product pages, calling
  hg-server from its own server, so shared links carry Open Graph tags (title, price, photo).
- **hg-studio** is a single-page app served as static files by a small server that also does the
  proxying. It does not capture the YouTube tab itself: frames come from hg-media (5.5) through
  hg-studio's own server (`/media-api`), or from a pasted or uploaded screenshot, or from the
  show's video (5.8), so it works in any modern browser.
- The apps hold **no business rules**. Prices, stock, numbering and order status are decided by
  hg-server only.

### 3.4 Deployment

| Container | Public address (example) | Talks to |
|---|---|---|
| `storefront` | `hglobal.example` | hg-server (internal network) |
| `hg-studio` | `studio.hglobal.example` | hg-server (internal network) |
| `hg-server` | not public, except `/hooks/*` for the payment provider | PostgreSQL, object storage, YouTube (Data API; video via yt-dlp, 5.8), payment provider, email, Telegram |
| `hg-media` | not public, except its RTMP port (1935) for PRISM | YouTube (live pull with yt-dlp and ffmpeg; the optional copy over RTMPS); called only by hg-studio's server with a shared token; later gives hg-agent frames and audio (5.5) |
| `hg-agent` | not public | hg-server `/internal-api` (private network), hg-media (frames, audio), model APIs, speech-to-text (5.6) |

- One reverse proxy (TLS) in front routes the two domains and `/hooks/*`.
- hg-media's RTMP port (1935) is reached directly by the broadcaster. It is not
  behind the web proxy. Its HTTP API stays on the internal network.
- hg-server, its job runner and hg-agent are one image started in different modes. `--http` and
  `--jobs` run in one process by default and can be split later; `--agent` always runs as its own
  container, so it can be restarted, scaled down or switched off without touching the shop.
- hg-studio can additionally be limited to staff networks or put behind an access gateway, since
  only staff use it.

## 4. Product model: spontaneous listing

### 4.1 What a product is

| Entity | Fields | Notes |
|---|---|---|
| **Product** | `id`, `title`, `description`, `price_won`, `status`, `source`, `specs` (key/value), `tags`, `details_complete`, `created_by` | Only a **photo and a price** are required. `title` defaults to `Live #9` and can be edited later. `source` is `live_capture` or `manual`. |
| **Option** | `product_id`, `name` (e.g. "Color", "Size"), `position` | Free text, per product. No master list. |
| **Option value** | `option_id`, `label` (e.g. "Brown", "Mini"), `hex1`, `hex2` | `hex1` draws the swatch; `hex2` makes it two-tone (Ivory / Black). Both optional. |
| **Variant** | `id`, `product_id`, option values, `price_override_won`, `stock_mode`, `stock_qty`, `held_qty`, `sold_qty`, `status` | One per sellable combination. A product with no options has one variant. |
| **Media** | `product_id`, `kind` (`photo`, `inspection_photo`, `inspection_video`), `object_key`, `position` | The inspection photos and video on the product page are product media, uploaded before or at sale. |

`status`: `draft` → `live` → `hidden` (after the stream's N days) → `archived`. `live` means
buyable and visible.

### 4.2 Keeping data consistent without masters

- **Suggestions, not masters.** When the CS rep types a color or size, Studio suggests the labels
  used most in the last 90 days (`GET /studio-api/catalog/suggestions?option=Color`). Picking one reuses
  its label and swatch color, so "Brown" stays one spelling with one hex.
- **Swatch colors are optional.** Without a hex, the swatch shows the label as a chip.
- **Details later.** `details_complete` is false until a title, description and specs are filled in.
  The after-stream list in Studio shows every product still missing them.

### 4.3 Stock and holds

```
available = stock_qty − held_qty − sold_qty        (stock_mode = counted)
available = unlimited until marked sold out          (stock_mode = until_sold_out)
```

- **Hold at Buy now (D4).** One conditional update takes the hold:
  `UPDATE variants SET held_qty = held_qty + $n WHERE id = $1 AND stock_qty − held_qty − sold_qty >= $n`.
  No row updated means sold out, so two buyers can never both get the last one.
- Holds live 10 minutes and are released by a job, by abandoning checkout, or by converting into a
  paid order (`held → sold`).
- **Cancel before shipping returns the stock; cancel after shipping does not.**

## 5. Live commerce (`live` module)

### 5.1 Show and show item

| Entity | Fields | Rules |
|---|---|---|
| **Show** | `id`, `youtube_video_id`, `title`, `scheduled_at`, `status` (`draft`, `scheduled`, `live`, `ended`), `started_at`, `ended_at`, `display_days_after`, `next_number`, `host_name`, `ingest_key_version`, `ingest_started_at`, `created_by` | `started_at` is when staff pressed 방송 시작. `ingest_started_at` is when the relay first received the stream; it and `ingest_key_version` go away with the relay (5.5). The ingest key is derived from a server secret and the version, so nothing secret is stored. |
| **Show item** | `id`, `show_id`, `number`, `source` (`captured`, `matched`), `product_id`, `pinned`, `broadcast_offset_sec`, `capture_id`, `keep_listed`, `hide_at`, `published_at`, `published_by` | `number` is unique per show and **never reused or renumbered once the show is live**. |
| **Capture** | `id`, `show_id`, `object_key`, `content_type`, `width`, `height`, `broadcast_offset_sec`, `source` (`relay`, `upload`; `video` planned, 5.8), `created_by` | A full-resolution frame from the relay's ring buffer, an uploaded screenshot or photo, or (planned) a frame of the show's video. The crop is applied at quick listing; the cropped image becomes the product's first photo. |

- **Nothing is prepared before a stream.** A show starts with no items; every product is listed on
  air, from No.1 (decided 2026-11-08, replacing the earlier "preselected No. 1–8"). `captured` is a
  new product from a frame; `matched` is an existing catalog product shown again on air.
- An item takes `next_number` inside its publishing transaction.
- Ending a show sets `hide_at = ended_at + display_days_after` on every item not `keep_listed`.
- Items are listed while the show is live and after it ends (5.8); a draft or scheduled show
  takes none. An item listed after the end gets `hide_at = published_at + display_days_after`.

### 5.2 Quick listing (the core flow)

Target: under 60 seconds from capture to a buyable item; the server's share under 1 second.

```
hg-studio                               hg-server
  │ POST /studio-api/shows/{id}/captures/relay { seq } ▶ take that frame from the relay's ring
  │                                    buffer, save it, offset = its time in the stream
  │   or POST /studio-api/shows/{id}/captures (file) ▶ a pasted or uploaded screenshot,
  │                                    offset estimated (5.8); also a frame taken from
  │                                    hg-media, with its offset_sec (5.5)
  │ ◀── capture (+ match suggestions, Phase 2)
  │ POST /studio-api/shows/{id}/items/quick (Idempotency-Key)
  │      { capture_id, crop, price, title?, options[], stock }
  │                                    ├─ save cropped photo to storage   (before the transaction)
  │                                    └─ one transaction:
  │                                         product (status live) + options + variants + stock
  │                                         + media + show item (number = next_number)
  │                                         + event live.item_published
  │ ◀── item                           after commit → SSE hub → every viewer
```

- **All or nothing.** If anything fails, the transaction rolls back and nothing is visible; Studio
  shows the error and the rep presses Publish again. A photo uploaded for a failed attempt is
  removed by a cleanup job.
- The `Idempotency-Key` makes a double click or a retry after a timeout return the same item.
- **Matched item** (Phase 2): if the rep picks an existing product, no product is created. The show
  item links to it, and the price can be changed in the same request.

### 5.3 Live feed to viewers (SSE)

- `GET /api/shows/{id}/events` is a Server-Sent Events stream. Each frame carries the **full item
  snapshot**, so viewers never need a follow-up request:
  `event: item` · `data: {"type":"live.item_published","item":{…}}`.
- Event types: `live.show_started`, `live.show_ended`, `live.show_updated`, `live.item_published`,
  `live.item_updated` (price, title, photos, stock, sold out), `live.item_pinned`,
  `live.item_unpinned`.
- **Stock changes are pushed, not polled.** Holds, orders and cancels happen in the same process, so
  every catalog change to a featured product publishes `live.item_updated` with the full item.
  Merging repeated changes into one frame per second is not built yet.
- `Last-Event-ID` replays from the `events` table (kept 24 h). Older than that, the server tells the
  client to reload `GET /api/shows/{id}`.
- Heartbeat every 15 s; the reverse proxy must not buffer `text/event-stream`.
- **One instance is enough** for the expected 1–2k viewers. If a second instance is ever needed,
  the hub fans out through PostgreSQL `LISTEN/NOTIFY`, so no message broker is required.
- `GET /api/shows/{id}` is served from an in-memory snapshot of each live show, kept current by the
  same events, so a burst of page loads when the host says "No. 5" does not hit the database.

### 5.4 YouTube

- YouTube Data API v3, `videos.list?part=liveStreamingDetails,snippet`: actual start time and
  concurrent viewers, polled every 30 s while a show is live (about 360 quota units for a 3-hour
  stream; the default daily quota is 10,000).
- PRISM Live Studio streams to YouTube directly (D9). The Data API is used for the viewer count,
  and hg-studio's server uses it to find the channel's current live video on `/live`.
- Broadcast offset: with an hg-media frame, its capture time from the stream (5.5); with a video
  frame, its time in the video (exact); with a screenshot during the stream, the time since
  `started_at` minus `HG_STREAM_DELAY` (an estimate). Replay link:
  `youtube.com/watch?v={id}&t={offset}s`.
- After the stream, the show's recording can be fetched with yt-dlp for the video source (5.8).
- API key stored as a secret, not in the repo. If YouTube's API is unreachable, the viewer count is
  hidden. Listing never waits on YouTube.

### 5.5 Live stream: hg-media (D9, D12)

hg-media is a separate Go program that turns the show's live stream into frames for the CS rep
(and later hg-agent). hg-server is not in the video path and does not know whether a stream is
running; hg-studio decides which input to use and saves the frame staff pick as a normal capture.

```
 PRISM Live Studio on location ─── RTMP ───▶ YouTube ──▶ viewers
        │                                     ▲  │
        │ RTMP (the PRISM path)               │  │ HLS pull: yt-dlp finds the stream, ffmpeg reads it
        │ rtmp://<server>:1935/live/<key>     │  │
        ▼                       copy (always) │  ▼
 ┌──────────────────────── hg-media ────────────────────────┐
 │ input: prism | youtube  ─▶ JPEG frames, 8 fps ─▶ ring buffer (last 60 s) ──▶ MJPEG preview
 │ while PRISM is connected: copy unchanged ─▶ YouTube (RTMPS, channel key saved in 방송 준비)
 └──────────────────────────────▲───────────────────────────┘
                                │ /v1/streams/{show}  (shared token, internal network)
 hg-studio server (/media-api: staff session and role checked with hg-server)
                                │
 live console: PRISM | YouTube switch, preview, Space = capture, step back
        │ the chosen frame
        ▼
 hg-server  POST /studio-api/shows/{id}/captures?offset_sec=  (the existing upload)
```

**Inputs.**

| Input | How | Delay | Status |
|---|---|---|---|
| **YouTube** | yt-dlp resolves the live HLS playlist of the show's `youtube_video_id`; ffmpeg reads it from the live edge. When ffmpeg stops (the playlist URL expires after a few hours, or the network drops) hg-media resolves again and restarts; when YouTube says the video is no longer live, the stream ends. | 5–20 s behind the camera, recompressed by YouTube | Built 2026-11-19 |
| **PRISM** | PRISM adds a custom RTMP destination next to YouTube: URL `rtmp://<server>:1935/live`, stream key made in 방송 준비 and shown that once (hg-media keeps only its hash; a lost key is replaced by a new one); the same for every show, so PRISM is set up once. ffmpeg listens for one sender, all the time. It logs a wrong key but accepts it, so hg-media reads ffmpeg's log first and drops a wrong sender before using any of its frames or video. | about 1–2 s, original quality | Built 2026-11-19 |
| **PRISM + copy to YouTube** | PRISM sends only to hg-media. Whenever PRISM is connected with the right key, a separate ffmpeg copies the stream unchanged to YouTube with the channel's stream key, saved once in 방송 준비 (managers; shown afterwards only as its last four characters). It starts afresh on each PRISM connection, stops when PRISM leaves, restarts on its own when YouTube drops the connection, and never slows the frames. Without a saved key nothing goes to YouTube, and 방송 준비 and the console say so. YouTube setup, once: a reusable stream key with auto-start and auto-stop; PRISM sends H.264 and AAC with a keyframe every 2 s. | Viewers: about the same as PRISM straight to YouTube | Built 2026-11-19; automatic 2026-11-24 |

**Rules.**

- **One stream at a time.** Starting a stream for a show stops any other. Switching input restarts
  the reader; the frames already in the buffer stay until they age out.
- **hg-studio starts and stops it.** The console's switch calls `PUT /media-api/shows/{id}`
  (`{source: "prism"}` or `{source: "youtube"}`); hg-studio's server checks the
  staff session and the `cs` role with hg-server, reads the show (it must be live; YouTube also
  needs its link) and calls hg-media. 방송 종료 stops it, but not PRISM's copy to YouTube, which
  follows PRISM's connection: the broadcast on YouTube ends when PRISM stops. hg-media stops a
  stream nobody has asked about for 10 minutes, unless frames are still arriving.
- **The broadcaster only starts PRISM.** hg-media listens for PRISM from its start to its shutdown
  (decided 2026-11-24, after a broadcaster's PRISM failed because nobody had picked PRISM in the
  console and the show's key had changed). PRISM's frames go to the show that chose PRISM; the
  console picks PRISM by itself when a live show has no input. Ending the show, or switching to
  the YouTube pull, leaves PRISM connected. Waiting costs one sleeping ffmpeg (about 47 MB, no
  CPU, no traffic).
- **Stalls.** A YouTube pull with no frame for 30 s, or a PRISM connection with none for a minute,
  is dropped and reconnected.
- **Offsets.** For each frame hg-media reports the wall time it arrived and an estimate of its
  position in the broadcast. YouTube pull: the playlist's `EXT-X-PROGRAM-DATE-TIME` gives the
  delay to the live edge, and yt-dlp gives the broadcast's start. PRISM: seconds since the first
  frame hg-media received for the show, which is when YouTube's broadcast began to within a few
  seconds. hg-studio sends that position as
  `offset_sec` with the capture, so the replay link lands within a few seconds.
- **No secrets in the browser.** The browser only talks to hg-studio's `/media-api`; the token
  between hg-studio and hg-media (`HG_MEDIA_TOKEN`) stays on the servers.

**Failure.**

| Failure | What happens | Mitigation |
|---|---|---|
| hg-media down, or YouTube blocks the pull | No preview or Space capture; the broadcast is unaffected | Paste or upload a screenshot (manual source); list from the video after the stream (5.8) |
| YouTube's stream ends or stalls | The reader retries every few seconds; the console shows 재연결 중 | Switch to PRISM |
| A sender uses a wrong key | Dropped before any frame or video is used; logged | Make a new key in 방송 준비 and enter it in PRISM |
| Copy to YouTube drops | Frames continue; the console shows YouTube 재연결 중 | ffmpeg restarts the copy (1 s, doubling to 15 s) |
| hg-media or the server goes down | The YouTube broadcast stops | PRISM's second profile straight to YouTube, one switch away; then the YouTube pull for frames |
| No YouTube stream key saved | PRISM's broadcast reaches staff but not YouTube; 방송 준비 warns, the console shows YouTube 송출 안 됨 | Save the key in 방송 준비 |
| Network from location is weak | YouTube buffers; frames arrive late | Lower PRISM's bitrate |

**yt-dlp.** The same risks as the video source (5.8) apply: YouTube's terms, blocked server
addresses, and format changes that need a yt-dlp update. hg-media pins yt-dlp's version in its
image.

**Security.** Plain RTMP sends the stream key unencrypted, and the key is the same for every show,
so a leaked key works until a manager makes a new one in 방송 준비 (which drops a sender using the
old one at once). The key is shown only when made; hg-media stores its SHA-256. A sender with the key can only put frames
in front of staff and on the channel's YouTube. The YouTube stream key is kept as it is (hg-media must send it), in a file only hg-media reads; the API shows only its last four characters. RTMPS on 1935 would need a TLS certificate for hg-media.
**MediaMTX** (a media server with per-stream passwords, RTMPS and SRT) can take over the listening
later if several broadcasts must run at once.

**History.** The 2026-11-07 prototype ran an SRT relay inside hg-server that copied an OBS stream to
YouTube ([docs/prototype/relay.md](../prototype/relay.md)). Its frame buffer, MJPEG preview,
capture flow and separate YouTube pusher carry over to hg-media.

### 5.6 Agent listing (optional, Phase 2)

With frames arriving before YouTube, an agent can prepare listings while the host is still talking.
The agent reads frames from whichever source the show has (5.8): hg-media's ring buffer during the
stream (5.5), or the frames of the show's video afterwards. Without either (a show listed only by
hand), the agent has nothing to watch.
**The agent never creates a product.** It creates a **listing proposal**, a record only staff can see
in hg-studio. A product exists only after a CS rep presses Publish (D10).

#### Flow

1. **Detected.** hg-server sends sampled frames that changed (frames that barely differ are
   skipped) to a small, cheap vision model, which answers "is a new product being shown, and
   where?". On a yes, hg-server creates a proposal in `detected` with that frame's stream timestamp.
   hg-studio shows a placeholder card ("Product spotted at 00:42:10…").
2. **Drafting.** hg-server collects 3–4 sharp frames around that moment from the ring buffer, the
   last minute of transcript, and similar existing products (image matching). A stronger model fills
   in the proposal's fields.
3. **Ready.** The filled-in card appears in hg-studio's quick-listing panel. Fields the agent was
   unsure of are highlighted, and empty fields must be filled in by the rep.
4. **Published or dismissed.** The rep corrects what is wrong and presses **Publish**. That runs
   the normal quick-listing transaction (5.2) with the proposal's ID, and the proposal records the
   item it became. **Dismiss** records a reason (`not_a_product`, `duplicate`, `wrong_item`, `other`).

#### States

```
detected ──▶ drafting ──▶ ready ──┬──▶ published   (CS rep pressed Publish)
    │            │                ├──▶ dismissed   (CS rep dismissed, with a reason)
    │            └──▶ failed      └──▶ expired     (no action within the time limit)
    └──────────────▶ merged        (same product as an open proposal or a live item)
```

- `failed`: the model call failed or returned an unusable answer. The card offers **Retry** and
  **List manually**, which opens the normal quick-listing form with the frames already attached.
- `expired`: not acted on within 10 minutes (a setting) or by the end of the stream. The record is
  kept for measurement.
- `merged`: see "No duplicates" below.
- A proposal moves to `published` only inside the quick-listing transaction, so it can be published
  once at most. A second Publish returns the item already created.

#### What a proposal holds

```json
{
  "id": "prop_01J…",
  "show_id": "show_01J…",
  "status": "ready",
  "detected_at_ms": 2530400,
  "evidence": {
    "frames": ["cap_…a", "cap_…b", "cap_…c"],
    "best_frame": "cap_…b",
    "crop": { "x": 412, "y": 160, "w": 520, "h": 610 },
    "transcript": { "from_ms": 2471000, "to_ms": 2531000, "text": "…이 가방 십사만구천원…" }
  },
  "kind": "new",
  "match": null,
  "fields": {
    "title":   { "value": "Woven shoulder bag", "confidence": "high" },
    "price":   { "value": 149000, "heard": "십사만구천원", "confidence": "medium" },
    "options": [
      { "name": "Color", "values": [ { "label": "Brown", "hex1": "#4a3f35" } ], "confidence": "high" },
      { "name": "Size",  "values": [], "confidence": "none" }
    ],
    "stock":   { "mode": "until_sold_out", "confidence": "low" }
  },
  "models": { "watcher": "…", "drafter": "…", "cost_won": 92 },
  "published_item_id": null,
  "dismiss_reason": null,
  "merged_into": null
}
```

| Field | Meaning |
|---|---|
| `evidence` | Why the agent proposed what it did: full-resolution frames from hg-media's buffer (stored as captures), the crop for the product photo, and the transcript excerpt with its stream times. |
| `kind` | `new` (create a product), `existing_product` (a catalog product matched; Publish adds it to the stream without creating a product, and the price can still be changed), or `already_in_show` (this stream already has it as an item). |
| `match` | For `existing_product` / `already_in_show`: the product and show item, with the match score. |
| `fields.*.confidence` | `high`, `medium`, `low` or `none`. hg-studio highlights `low` and `medium`; `none` leaves the field empty and the rep must fill it in. |
| `fields.price.heard` | The words the price came from, so the rep can check it at a glance. The price is the field most likely to be costly if wrong. |
| `models` | Which models drafted it and what it cost, so cost per listing can be tracked. |

#### No duplicates

The host often shows the same bag several times, or comes back to it later. Before creating a
proposal, hg-server compares the new detection with:

- **open proposals in this show**: the same product within a few minutes is merged into the
  existing proposal (its frames and transcript are added). The new detection is stored as `merged`
  with `merged_into`.
- **live items in this show**: a match becomes `already_in_show`. The card says "No. 9 is being
  shown again" and offers **Pin as worn or held today** instead of Publish.

#### Approval rules (D10)

- Only staff with the `cs` role or above can publish or dismiss a proposal.
- The agent cannot call Publish. There is no path from a proposal to a live product that skips a
  person.
- Publishing records both `published_by` (the rep) and the proposal ID on the item, so every listing
  can be traced back to its evidence.

#### Studio updates in real time

hg-studio's staff SSE stream (`/studio-api/shows/{id}/events`) carries `proposal.detected`,
`proposal.ready`, `proposal.failed`, `proposal.merged`, `proposal.published`, `proposal.dismissed`
and `proposal.expired`. Each event carries the full proposal. When two reps watch the console, a
proposal one of them publishes disappears from the other's queue at once.

#### Measuring accuracy

Every proposal is kept with its outcome, so hg-studio can report per stream:

- the share of proposals published versus dismissed (and why);
- per field, how often the rep changed the agent's value. Price matters most;
- time from detection to `ready`, and from `ready` to published;
- model cost per published item.

This is the evidence for any later decision to let the agent publish some items alone (for
example, matched existing products with a high price confidence).

#### Cost and timing

- Estimated model cost: **about $5–10 per 3-hour stream** with about 40 listings (cheap watcher
  plus a stronger model per listing), before speech-to-text. To be confirmed with a pilot on a
  recorded stream.
- A proposal can be ready before YouTube viewers even see the product. Publishing at that moment is
  fine (the item appears as the host starts talking about it), but the console shows the YouTube
  delay so the CS rep knows what viewers currently see.

#### Where it runs: hg-agent

The agent's load is small (one frame every 2 s to the watcher, 40–60 drafting calls per stream, one
audio stream, about 70 MB of frames in memory). It still runs as its **own process**, for reasons
other than scale:

- **Failure isolation.** It handles large images, slow model calls, retries and a third-party
  speech service. A memory spike or stuck loop there must not slow checkout at the moment the host
  holds up an item and hundreds of viewers press Buy.
- **It changes more often.** Prompts, models, thresholds and duplicate rules will be tuned stream by
  stream. Restarting the agent never restarts the shop.
- **It is optional.** If the agent is off, broken or over budget, manual listing works as before.
- **Room for another runtime.** Self-hosted image matching or speech models would bring Python or
  a GPU, which do not belong in the shop's process.

**How:** the same Go codebase and image, started as `hg-server --agent` in its own container. It is
worth a separate program only if models move to self-hosting (Python, GPU), several streams run at
once, or another team owns it.

**The split:** hg-agent perceives, hg-server decides.

| Stays in **hg-server** | Runs in **hg-agent** |
|---|---|
| Video frames (manual capture needs them; the live frame buffer is in hg-media) | Sampling frames and skipping near-duplicates |
| `listing_proposals` table and its states | Watcher and drafting model calls, retries, cost tracking |
| Duplicate checks against open proposals and live items | Speech-to-text from hg-media's audio or the video's sound, transcript windows |
| Publish (quick-listing transaction), dismiss, expiry | Image embeddings for matching |
| Nearest-product search over stored embeddings (pgvector) | Model, prompt and threshold configuration |
| Studio SSE events, permissions, accuracy reports | Per-stream cost cap |

**Internal API** (`/internal-api/…`, private network, service token; hg-server validates every
request as it would a user's):

| Method | Path | Does |
|---|---|---|
| GET | `/events` | SSE: shows started and ended, items published (to embed their photos) |
| GET | `/shows/{id}/frames?from=&scale=` | Sampled frames from the ring buffer, downscaled for the watcher |
| POST | `/shows/{id}/captures` `{ at }` | Keep a full-resolution frame as a capture for evidence |
| POST | `/shows/{id}/detections` | Report a sighting. hg-server answers `detected` (with a proposal ID), `merged` or `already_in_show`, so the agent drafts only new ones |
| PUT | `/proposals/{id}/draft` | Submit drafted fields, evidence and model cost; the proposal becomes `ready` |
| POST | `/proposals/{id}/fail` | Drafting failed, with a reason |
| POST | `/catalog/similar` `{ embedding }` | Nearest existing products and live items |
| PUT | `/products/{id}/embedding` | Store a photo's embedding after publishing |
| POST | `/agent/heartbeat` | Agent status, model latency, cost so far this stream |

**When the agent is down or over budget:**

- hg-server marks a proposal still `drafting` after 2 minutes as `failed`. The card offers
  **List manually** with its frames.
- hg-studio shows "Agent offline" or "Agent paused: cost cap reached" from the heartbeat. Manual
  capture and quick listing are unaffected.
- The agent holds no state that matters. After a restart it reads the open proposals and continues
  from the current position in the stream.

#### Data and API

- Table `listing_proposals`: `id`, `show_id`, `status`, `detected_at_ms`, `evidence` (JSONB, capture
  IDs), `kind`, `match` (JSONB), `fields` (JSONB), `models` (JSONB), `published_item_id`,
  `dismiss_reason`, `merged_into`, `decided_by`, `created_at`, `decided_at`.
- `GET /studio-api/shows/{id}/proposals?status=ready` lists the queue.
- `POST /studio-api/shows/{id}/items/quick` takes an optional `proposal_id`; the request carries
  the fields as the rep corrected them.
- `POST /studio-api/proposals/{id}/dismiss` `{ reason }` and `POST /studio-api/proposals/{id}/retry`.

### 5.7 After the stream

- **Auto-hide job** (every minute): products whose show items passed `hide_at` and are not
  `keep_listed` move to `hidden`. Hidden products disappear from the site but keep their page for
  past orders and links.
- **Recap**: `GET /api/shows/{id}/recap` lists every item with its replay moment. Studio gives a
  share link and image for the KakaoTalk post. Sending through the Kakao API is Phase 3.
- **Completion list**: products from the stream with `details_complete = false`.
- **Deleting a show** (built 2026-11-08): `DELETE /studio-api/shows/{id}?products=keep|delete`,
  manager only, refused while the show is live (`show_live`). The show, its items and captures and
  their files are deleted; orders stay. `keep` (default) leaves the products exactly as they were,
  so ones still on sale keep selling and must be hidden by hand if needed. `delete` deletes the
  products too, except ones listed in another show (left alone) and ones in an order or checkout
  (archived, so the order keeps its product and photo). The answer counts deleted, archived and kept
  products.

### 5.8 Listing sources: manual, live stream, video (D11)

hg-server keeps the product list and the numbered items, and does not care where a frame came
from: every source ends in the same quick-listing transaction (5.2). hg-studio, and later hg-agent,
choose the source.

| Source | Frames from | When | Replay time | Status |
|---|---|---|---|---|
| **Manual** | A screenshot or photo staff paste or upload; or a product made on the 상품 screen without a show | During the stream and after it | During: time since `started_at` minus `HG_STREAM_DELAY` (estimate). After: the second the YouTube player in Studio is paused at (exact) | Built |
| **Live stream** | hg-media's ring buffer (5.5): PRISM over RTMP, or the YouTube pull | While live | YouTube pull: from the playlist's dates. PRISM: seconds since the first frame. Both within a few seconds | Built |
| **Video** | The show's recording: downloaded with yt-dlp from its YouTube link, or the MP4 uploaded from YouTube Studio | After the stream | The frame's time in the video (exact) | Built |

**Listing after the stream (built 2026-11-08).** An ended show accepts captures and quick listing
(a draft or scheduled show still answers `show_not_live`):

- Numbers continue from `next_number`; the recap and sales include the new items.
- An item listed after the end gets its own sale period, because `ended_at + display_days_after`
  may already be past: `hide_at = published_at + display_days_after` (decided 2026-11-08). 계속
  판매 works as for any item. Changing the show's days moves each item's hide time from
  `greatest(ended_at, published_at)`.
- Manual: Studio's "방송 후 상품 등록" screen (`/shows/:id/list`) embeds the show's YouTube video
  (IFrame Player API) with 1 s and 5 s steps. Staff pause at a product, take a screenshot with the
  system's tool and paste it (the browser cannot read frames from YouTube's player); the player's
  time is sent as `offset_sec` and becomes the capture's `broadcast_offset_sec`. Without a YouTube
  link, staff type the time or leave it empty (no replay time).
- Video: captures get `source = video` and the frame's second as the offset, so the replay link
  opens exactly there.

**The video source (built 2026-11-08).** Package `internal/video`, table `show_videos`.

- Studio starts it on an ended show: `POST /studio-api/shows/{id}/video` (yt-dlp from the show's
  YouTube link) or `POST /studio-api/shows/{id}/video/upload` (MP4, QuickTime or WebM, streamed to
  storage, 8 GB by default). Starting again replaces the frames; `DELETE .../video` removes them.
- A worker goroutine next to the jobs (`hg-server -jobs`) claims queued videos with `FOR UPDATE
  SKIP LOCKED`, keeps them with a 20 s heartbeat (another process takes over after 2 minutes of
  silence), and runs: yt-dlp (video only, up to 1080p, H.264 when offered) or a copy of the
  upload into `HG_VIDEO_WORK_DIR` → ffprobe for the length → ffmpeg `fps=1`, scaled to at most
  1280 px, JPEG → storage at `videos/<show>/<version>/<second>.jpg`. Frame n is second n. Status
  goes `queued → processing (downloading, extracting, with a percentage) → ready | failed`.
- The work directory and the uploaded file are removed when done; frames are removed with the
  show or the video. Each start has its own `version` in the keys, so an old run never touches
  a new one's frames.
- Studio: `GET .../video` (polled while processing), frames at `GET .../video/frames/{sec}?v=`,
  and `POST /studio-api/shows/{id}/captures/video {sec}` copies a frame into a capture. With
  frames ready, Space in 방송 후 상품 등록 captures the frame at the player's time, with the
  seconds around it to pick from; without a YouTube link, staff type the time.
- Not done yet: the sound for hg-agent (5.6), a sale period per frame range, deduplicating still
  frames.
- **yt-dlp risks:** YouTube's terms allow downloading only through YouTube's own features, even
  for your own channel; YouTube often blocks server addresses or asks for sign-in cookies; a live
  recording takes time to be processed after the stream. The uploaded MP4 (YouTube Studio's own
  download) goes through the same pipeline and is the fallback.

## 6. Orders, payment, customs

### 6.1 Order lifecycle

The meeting's flow (order → inspection → customs number → shipping) becomes the status machine:

```
pending_payment ──paid──▶ paid ──▶ inspecting ──▶ customs_check ──▶ shipped ──▶ delivered ──▶ completed
      │                    │            │               │
      └── 10 min unpaid ───┴── cancel (refund, stock returned) ──┘        cancel after shipping:
                                                                          refund, stock not returned
```

- **inspecting**: staff attach inspection photos/video for this order. The customer sees them in the
  order and on the product page if they are product media.
- **customs_check**: the order's customs number (PCCC) is checked before shipping. MVP: format check
  (`P` + 12 digits) plus a staff confirmation. Later: Korea Customs (UNI-PASS) lookup, once API
  access is confirmed.
- **shipped** requires a carrier and tracking number.
- **Order number** `HG-YYMMDD-XXXXX` (e.g. `HG-261107-7KQ4M`): the order date in Korea time and five
  random characters (digits 2–9 and consonants, so nothing to confuse and no words), which do not
  reveal how many orders a day brings. Easy to read out on the phone or in KakaoTalk; the internal
  ID stays a UUID.
- Every change is an event: Telegram alerts for staff, email (later Kakao) to the customer, and a
  live update in Studio.

### 6.2 Checkout

1. **Buy now** (or checkout from cart) takes holds (4.3) and opens a checkout that expires with them.
2. The customer confirms the address and customs number (saved in their account for next time).
3. **Pay** creates the order `pending_payment` and a payment with the provider. The price is always
   recomputed on the server; the client never sends a total.
4. The provider's webhook marks the payment succeeded. The order becomes `paid` and holds become sold
   in one transaction. Webhooks are verified, idempotent, and reconciled by a job that asks the
   provider about anything still pending.
5. Virtual-account orders stay `pending_payment` until the deposit webhook arrives. They get a longer
   deadline (e.g. 24 h) while still holding stock, which needs a decision for one-of-a-kind items.

### 6.3 Payment module

- One `Provider` interface (`CreatePayment`, `VerifyWebhook`, `Refund`, `Lookup`) with one adapter
  for the chosen PG (D2) and a fake adapter for development and tests.
- Payments and refunds are stored with the provider's IDs; amounts are whole won.
- Refunds go through the provider first; the order changes only after the provider accepts.

## 7. Accounts, chat, notifications

- **account**: customers (Kakao, phone or email sign-in, 7.1), staff (roles `owner`, `manager`, `cs`), saved
  addresses with an optional customs number. Sessions are HttpOnly cookies held by hg-server, not
  tokens in the browser. Customers sign in on storefront, staff on hg-studio, with separate cookies
  and separate API surfaces (3.3).
- **Roles** decide Studio access: `cs` can run the live console, list items, answer chat and move
  orders through inspection; `manager` adds refunds, stream setup and settings; `owner` adds staff
  management.
- **support**: one conversation per customer, messages with optional product or order references,
  SSE to both sides. Replaces KakaoTalk for 1:1 questions. The Studio Chat tab is its inbox.
- **notify**: Telegram alerts for staff (new order, paid, listing failed, stream started), email to
  customers (order paid, shipped, chat reply). Kakao messages are Phase 3.

### 7.1 Customer sign-in: email now, Kakao and phone later (D3)

**Now:** email and password only (built: `/api/auth/register`, `/api/auth/login`). Sending email
(SMTP) is deferred too (2026-11-07), so there is no password reset or email verification yet;
until then a customer who forgets their password contacts staff. **Later**
(on hold, 2026-11-07): Kakao and phone, designed below so adding them does not change existing
accounts.

One customer can have several **identities**; any of them signs in to the same account.

| Method | How | Needs |
|---|---|---|
| **Kakao** | Kakao Login (OAuth). hg-server receives the Kakao user id and stores it as an identity. | A Kakao Developers app. Basic login works with a nickname only; reading the phone number or email from Kakao needs a verified business app, so that part may wait for the permit. |
| **Phone** | Enter a Korean mobile number, receive a 6-digit code by SMS, enter it. | An SMS provider with a registered sender number, which needs business registration, so this may also wait for the permit. Until then a fake SMS provider logs the code (development only). |
| **Email** | Email and password (built). | Nothing. Email verification can come later. |

Rules:

- **Table `customer_identities`** (`customer_id`, `provider` = kakao / phone / email, `subject`
  = Kakao id, phone number in E.164 or email, `verified_at`), unique on (`provider`, `subject`).
  Today's `customers.email` and password move into it.
- **No automatic merging.** Signing in with Kakao never joins an existing account because an email or
  phone happens to match; a signed-in customer adds another method from their account page (the new
  identity is verified there first). This prevents someone from taking over an account through an
  unverified email.
- **The verified phone number** becomes the customer's contact number and is suggested at
  checkout.
- **Phone codes:** 6 digits, valid 3 minutes, 5 tries, only a hash stored; at most 5 codes per
  number per hour and per IP. Table `phone_codes`.
- **Provider interfaces** like payment: `KakaoAuth` and `SMSSender`, each with a fake for
  development and tests, so the flows can be built and tested before the permit.

### 7.2 Hosting on H-Global's server (D7)

```
Internet ── TLS proxy (Caddy: automatic HTTPS) ──┬── storefront   hglobal domain
                                                 ├── hg-studio    studio. subdomain
                                                 └── hg-server    /hooks only
PRISM Live Studio ──▶ YouTube, and ── RTMP :1935 ──▶ hg-media   (or only to hg-media, which copies to YouTube;
                                                                  or hg-media pulls YouTube's HLS)
hg-studio ──▶ hg-media (internal, /v1/streams)
hg-server ──▶ PostgreSQL 18, files on local disk (/data)
nightly: pg_dump + files ──▶ off-machine backup
```

What we need to know about the server before the first deployment:

| Item | Why |
|---|---|
| OS, CPU, RAM, free disk | Sizing; PostgreSQL 18 and the photo and video files live on it |
| Public IPv4, open ports (80, 443, and TCP 1935 for PRISM's RTMP) | TLS certificates and the broadcaster's upload |
| Bandwidth | hg-media receives the stream (from PRISM or YouTube): about 4–6 Mbps, ~8 GB for 3 hours. The copy to YouTube sends the same again upward whenever PRISM is connected. |
| Domain name | Storefront, studio subdomain, ingest address |
| Docker available, who has admin access | Deployment by Docker Compose |
| Where backups can go (another machine or cloud storage) | Every copy of the data must not live on one disk |

## 8. API outline

storefront calls `/api/…`, hg-studio calls `/studio-api/…` (staff session and role required). Paths
below are relative to those prefixes. The full contract lives in `api/openapi.yaml`.

| Area | storefront → `/api` | hg-studio → `/studio-api` |
|---|---|---|
| Live | `GET /shows/current`, `GET /shows/{id}`, `GET /shows/{id}/events` (SSE), `GET /shows/{id}/recap`, `GET /shows` (ended) | `GET/POST /shows`, `GET/PATCH/DELETE /shows/{id}` (delete: `?products=keep\|delete`), `POST /shows/{id}/start`, `/end`, `GET /shows/{id}/events` (SSE), `GET /shows/{id}/sales`; relay (until PRISM's input moves to hg-media, 5.5): `GET /shows/{id}/ingest`, `POST /shows/{id}/ingest/rotate`, `GET /shows/{id}/relay`, `/preview` (MJPEG), `/frames`, `/frames/{seq}`, `POST /shows/{id}/captures/relay`; `POST /shows/{id}/captures` (upload; `?offset_sec=` after the show), `POST /shows/{id}/items/quick` (live or ended) (optional `proposal_id`, Phase 2), `POST /items/{id}/pin`, `/unpin`, `/sold-out`, `PATCH /items/{id}`; video (5.8): `GET/POST/DELETE /shows/{id}/video`, `POST /shows/{id}/video/upload`, `GET /shows/{id}/video/frames/{sec}`, `POST /shows/{id}/captures/video`; planned: `GET /shows/{id}/proposals`, `POST /proposals/{id}/dismiss`, `/retry` (Phase 2) |
| hg-media (internal, 5.5) | — | Called by hg-studio's server with `Authorization: Bearer HG_MEDIA_TOKEN`: `GET/PUT/DELETE /v1/streams/{show}` (status; start or switch input `{source: youtube, youtube_video_id}` or `{source: prism}`; stop), `GET /v1/ingest` (PRISM's RTMP URL, whether a key exists, whether PRISM is connected), `POST /v1/ingest/key` (a new key, shown once), `GET/PUT/DELETE /v1/youtube-key` (the channel's YouTube stream key; only its last four characters are returned), `GET /v1/streams/{show}/preview` (MJPEG), `/frames?limit=`, `/frames/{seq}` (JPEG). hg-studio exposes the same under `/media-api/shows/{id}/…` to the browser. |
| Catalog | `GET /products`, `GET /products/{id}` (incl. broadcasts and inspection media) | `GET/POST /products` (`?incomplete=true` for the completion list), `PATCH /products/{id}`, variants, stock, media upload, `GET /catalog/suggestions` |
| Checkout | `GET/PUT /cart`, `POST /checkout` (Buy now / from cart, takes holds), `POST /checkout/{id}/pay` | — |
| Orders | `GET /orders`, `GET /orders/{id}`, `POST /orders/{id}/cancel` | `GET /orders`, `POST /orders/{id}/inspection`, `/customs-check`, `/ship`, `/deliver`, `/refund`, `GET /orders/events` (SSE) |
| Payment | — (provider webhooks arrive at `/hooks/payments/{provider}`) | `GET /payments`, refunds via orders |
| Account | `POST /auth/kakao`, `/auth/email`, `GET/PUT /me`, addresses | `POST /auth/login`, staff management |
| Support | `GET/POST /support/messages`, `GET /support/events` (SSE) | `GET /support/conversations`, reply, close, `GET /support/events` (SSE) |

hg-agent calls `/internal-api/…` (service token, private network only); its endpoints are listed in
5.6, "Where it runs: hg-agent".

## 9. Data (one PostgreSQL database)

| Module | Tables |
|---|---|
| account | `customers`, `staff` (sessions live in platform; `addresses` not built yet) |
| catalog | `products`, `product_options`, `option_values`, `variants`, `product_media` |
| live | `shows`, `show_items`, `captures`, `listing_proposals` (Phase 2) |
| checkout | `checkouts`, `checkout_lines`; holds are `held_qty` on `variants` (`carts` not built yet) |
| order | `orders` (incl. carrier and tracking), `order_lines` (snapshot of title, options, price, photo), `order_media`, `order_history` |
| payment | `payments`, `refunds`, `webhook_receipts` |
| support | `conversations`, `messages` |
| platform | `events` (event log + SSE replay), `sessions`, `schema_migrations`; idempotency is `show_items.idempotency_key` and `webhook_receipts` |
| Phase 2 | `image_embeddings` (pgvector) |

Migrations are plain SQL files in `migrations/`, applied in order on startup and tracked in a
`schema_migrations` table.

## 10. Non-functional

- **Load**: one process, 1–2k SSE connections, a few hundred requests per second at peaks. Live show
  reads come from memory; holds are single-row conditional updates.
- **Security**: staff routes need a staff session and role; public reads and SSE are rate-limited
  per IP; uploads accept images (5 MB) and videos (100 MB) only; payment webhooks are signature-checked.
- **Money**: whole won in integers, recomputed on the server, never trusted from the client.
- **Observability**: structured logs, error reporting (e.g. Sentry), and a log line per listing with
  capture-to-live time so the 60-second goal can be measured.
- **Backups**: nightly database dump and storage sync off the machine, with a tested restore.
- **Testing**: service tests against a real PostgreSQL 18 (a fresh schema per test); one end-to-end
  test that creates a show, quick-lists an item, buys it with the fake provider and ships it; browser
  tests for hg-studio and storefront.

## 11. Phases

| Phase | hg-server | storefront | hg-studio |
|---|---|---|---|
| **0 — Decide** (with the 11/08 design review) | Answer D1–D10. Agree this plan and `api/openapi.yaml` v0. | Design draft approved | Design draft approved |
| **1 — MVP** (about 6–8 weeks; the apps are built alongside hg-server against the contract and a mock server) | Platform (config, DB, migrations, sessions, SSE hub, jobs, storage). Accounts and staff roles. Catalog with spontaneous products, options, variants, stock, media. Live: shows (items listed on air from No.1), **media relay to YouTube with frame tap and preview (optional, D9)**, capture from the ring buffer or a screenshot, quick listing, pin, sold out, SSE feed, replay offsets, auto-hide. Checkout with holds; orders through shipping; one payment provider; Telegram alerts; email for paid and shipped. | Home (live banner, next stream), live page with SSE, product sheet and page, cart, checkout with hold timer and customs number, sign-in, order history. | Sign-in, stream setup (ingest URL and key), live console (relay preview, capture with step-back, quick listing, published list, pin, sold out, YouTube push status), order handling (inspection, customs check, ship, refund), product editing. |
| **2 — Match and follow up** (about 3–4 weeks) | **agent listing proposals (5.6)**: the `--agent` mode, `/internal-api`, speech-to-text; image matching (pgvector); recap; completion list; console stats per show; 1:1 chat; inspection media on the product page. | Recap page, chat, inspection section on the product page. | agent proposals and match suggestions in quick listing, after-stream screen, chat inbox, console stats. |
| **3 — Later** | Kakao messages, stream reminders, YouTube chat, customs number lookup, reviews, analytics per item. | Reminders, reviews. | Analytics. |

Suggested build order inside Phase 1. Each step ends with something working across the programs
involved:

1. **Skeleton:** the three programs start under `docker compose`; storefront and hg-studio proxy to
   hg-server; `api/openapi.yaml` v0 and generated clients; migrations; staff sign-in in hg-studio.
2. **Catalog:** products, options, variants, stock and media in hg-server; product editing in
   hg-studio; product page in storefront.
3. **Live stream (D9, D12):** built first as an SRT relay inside hg-server (2026-11-07); from
   2026-11-19 in hg-media: YouTube pull, PRISM's RTMP input with the copy to YouTube; next, the relay
   leaves hg-server.
4. **Live listing:** shows, captures and quick listing in hg-server; stream setup
   and the live console in hg-studio.
5. **Live feed:** events, SSE hub, in-memory show snapshot and stock push in hg-server; the live page
   in storefront updates without reload.
6. **Buying:** checkout and holds, orders, payment adapter and webhook, hold and unpaid-order jobs in
   hg-server; cart and checkout in storefront; order handling in hg-studio.
7. **Finish:** YouTube viewer count, auto-hide job, Telegram and email; one end-to-end test that runs a
   stream in hg-studio, buys the item in storefront and ships it.

## 12. Design follow-ups

- **Checkout** (D1 decided): Korean address with postcode search (the free Kakao/Daum postcode
  widget in storefront), a Korean mobile number, and the customs number field. Replace the US
  address in Figma. The 10-minute hold timer already matches D4.
- **Sign-in** (D3): email and password for now. Leave room on the screen for Kakao and phone later.
- **Quick listing**: the Color and Size chips should come from recently used labels with a "+ Add"
  for new ones (4.2). Hex is optional, and two-tone uses two hex values on one option value, which
  matches the components board.
- **Stock**: the "Unknown — sell until marked sold out" toggle matches stock mode `until_sold_out`.

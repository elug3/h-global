# hg-studio

**H-Global Studio**: the staff web app. The CS rep runs the live console here during a stream;
managers prepare streams. Korean UI, desktop only (1200 px and wider).

It talks only to hg-server's `/studio-api`, typed from [`../api/openapi.yaml`](../api/openapi.yaml).

## What is built

| Screen | Route | What it does |
|---|---|---|
| 로그인 (sign-in) | `/login` | Staff email and password. The session is an HttpOnly cookie set by hg-server. |
| 방송 (streams) | `/shows` | List of streams; managers create one. Ended streams open 방송 후 정리. |
| 방송 준비 (stream setup) | `/shows/:id/setup` | Title, YouTube link, schedule, host, days on sale after the stream, "공개 예정" toggle; **PRISM 송출 (RTMP)**: hg-media's URL for PRISM's custom RTMP destination, whether PRISM is connected now, and the stream key (the same for every show, entered in PRISM once): shown only right after a manager makes it with 스트림 키 만들기; a lost key is replaced with 새 스트림 키 만들기; a warning when no YouTube stream key is saved; **YouTube 송출**: the channel's YouTube stream key, pasted once from YouTube Studio (managers; afterwards shown only as its last four characters, with 변경 and 삭제), which hg-media uses to send PRISM's broadcast on to YouTube; **방송 중 상품 등록**: how listing works on air (nothing is prepared in advance; the first product listed is No.1) and recently used colors and sizes; 방송 시작. Managers can **방송 삭제** a draft or scheduled stream (with its captures). |
| 라이브 콘솔 (live console) | `/shows/:id/live` | Three columns, no page changes during a stream: **방송 화면** with a **PRISM | YouTube** switch, both through hg-media: PRISM takes PRISM's RTMP (about 1–2 s behind), which hg-media always copies on to YouTube while PRISM is connected; YouTube pulls the show's YouTube live (5–20 s behind). Each capture carries its place in the replay. A live show with no input picks PRISM by itself, so the broadcaster only starts PRISM. Without hg-media, hg-server's SRT relay is shown as before. Either way: preview, 캡처 with Space, 직전 장면에서 고르기; paste Ctrl+V or file upload of a screenshot; recent captures) · **빠른 등록** (drag to crop, name, price, color and size chips from recently used values or new ones with a swatch color, quantity or "수량 모름", publish as the next number, retry-safe) · **등록 상품** (newest first, sold/stock, pin "오늘 착용/소지", price edit, 품절 처리). Top bar: LIVE timer, the input's status ("PRISM 수신 중" and the copy's "YouTube 송출 중", "YouTube 재연결 중 (n회)" or, without a saved key, "YouTube 송출 안 됨"; "YouTube 수신 중 · 약 N초 지연", or the relay and its YouTube push), 방송 종료 (also stops hg-media's stream for the show; the copy to YouTube runs until PRISM stops). Live updates over SSE. |
| 방송 후 정리 (after the stream) | `/shows/:id/after` | Sales of this stream (판매액, 주문, 수량, 결제 대기, 취소·환불, 방송 시간) and per item; **계속 판매** per item and the hide date of the others; **방송 후 판매 기간** (changing it moves the hide dates); **정보 입력이 필요한 상품** (no real name or no description yet) with a link to fill them in; **다시보기 공유**: the KakaoTalk post text (items, prices, time in the replay, sale end) to copy. Managers can **방송 기록 삭제** an ended stream, choosing **상품은 남기기** (products stay as they are) or **상품도 삭제** (products deleted; ordered ones archived, ones in another stream left alone). |
| 방송 후 상품 등록 (listing after the stream) | `/shows/:id/list` | Opened from 방송 후 정리 of an ended stream. The stream's YouTube video with 1 s / 5 s steps. **녹화 영상 프레임**: YouTube에서 가져오기 (the server downloads the recording) or 녹화 파일 올리기 (with upload progress), then progress while frames are made; once ready, **이 장면 캡처** (Space) takes the frame at the player's time, with the seconds around it to pick. Without frames: pause, take a screenshot with the system's tool and paste it (Ctrl+V) or upload it, and the player's time goes with it (or type the time when there is no YouTube link). Then the console's 빠른 등록 and 등록 상품: numbers continue, and each item is on sale for the stream's days from its listing. |
| 주문 (orders) | `/orders` | Tabs by status with counts (default **처리 필요** = 결제 완료, 검수 중, 통관 확인), search by order number, recipient or phone, live updates; the menu badge shows orders waiting for staff. |
| 주문 상세 (order) | `/orders/:id` | Progress (결제 → 검수 → 통관 확인 → 배송 → 배송 완료 → 구매 확정), items and amounts, address with 개인통관고유부호 check, payment, history. **다음 할 일** panel: upload inspection photos/videos and finish inspection, confirm the customs code, ship with carrier and tracking number, mark delivered, close. **주문 취소** (manager): refund, with stock returned before shipping. |
| 상품 (products) | `/products` | Search, status filter, "정보 미완성만"; **새 상품** with colors, sizes and quantity. |
| 상품 편집 (product) | `/products/:id` | Name, price, status, description, specs, tags; photos (first is the main one); inspection photos and videos; price, stock mode, stock and sold out per option, or the whole product sold out. |
| 직원 (staff) | `/staff` | Owners only: add staff, change role, turn an account off, reset a password. |

Coming later: removing hg-server's SRT relay (plan 5.5), chat
(needs hg-server's chat), viewer count (needs the YouTube Data API), the recap share image, and
editing a product's options after it is created.

Roles follow hg-server: CS runs the console and moves orders through inspection and shipping;
managers also prepare streams, refund, and change what stays listed; owners also manage staff.

## Run it

```bash
# 1. hg-server on :8080 (see ../hg-server/README.md), allowing this app's origin:
#    HG_ALLOWED_ORIGINS=http://localhost:3001  (and HG_RELAY_ENABLED=true for the preview)
# 2. hg-studio
cd hg-studio
npm install
npm run dev            # http://localhost:3001, forwards /studio-api and /media to :8080
```

`HG_MEDIA_URL` (default `http://localhost:8090`) and `HG_MEDIA_TOKEN` connect the console's YouTube input to [hg-media](../hg-media/README.md); with Docker Compose the token is `dev-only-media-token-change-me`. Without them the PRISM side works and YouTube shows "방송 화면 서버(hg-media)에 연결할 수 없습니다".

`HG_SERVER_URL` changes where the dev server forwards `/studio-api` and `/media`, and where this process calls hg-server for the session (default `http://localhost:8080`).

`HG_YOUTUBE_API_KEY` and `HG_YOUTUBE_CHANNEL_HANDLE` (the handle without `@`) are optional. When both are set and hg-server has no show in progress, `/live` shows that channel's current YouTube broadcast. The key stays in this process. When the lookup cannot run (no key, no handle, a handle YouTube does not know, or a failed request), `/live` says so instead of "진행 중인 방송이 없습니다".

| Script | Does |
|---|---|
| `npm run dev` | Development server on port 3001, with the API proxy |
| `npm run build` | Type-check and build the server app into `build/` |
| `npm start` | Serve the production build (`react-router-serve`) on port 3001 |
| `npm run typecheck` | Generate route types, then TypeScript |
| `npm run gen:api` | Regenerate `src/api/schema.d.ts` from `../api/openapi.yaml` (run after the API changes) |
| `npm run test:e2e` | Browser test against a real hg-server (see below) |

## How it is built

- **React 19 + React Router 8** (server-rendered), **Vite 8**, **TypeScript 5.9**.
- **API:** `openapi-fetch` with types generated by `openapi-typescript`. A changed field in the
  API breaks `npm run build` instead of the screen. `src/api/client.ts` turns hg-server error codes
  into Korean messages.
- **Text:** every Korean string is in `src/i18n/ko.ts`. Adding English means translating that file.
- **Styles:** `src/styles.css`, tokens from the Figma components board (red is only for LIVE).
- **No tokens in the browser:** same-origin requests; the dev server or the production proxy
  (Caddy) forwards `/studio-api` to hg-server. `/media-api` is this server's own route: it checks
  the staff session and role with hg-server, then calls hg-media with `HG_MEDIA_TOKEN`. The session check runs in this process and forwards the cookie to `HG_SERVER_URL`. The YouTube key, when set, is read only here.

```
src/
  root.tsx               document shell
  routes.ts              routes
  routes/signed-in.tsx   session loader for signed-in pages
  youtube.server.ts      YouTube live lookup (server only)
  media.server.ts        calls to hg-media (server only)
  routes/media-api.ts    /media-api/shows/:id/…: session check, then hg-media
  auth.tsx               signed-in staff (name, role, logout)
  api/                   client.ts, schema.d.ts (generated), media.ts (/media-api from the browser)
  i18n/ko.ts             all UI text
  lib/                   format (₩, dates), hooks (load, SSE, debounce, interval)
  components/            Layout (left rail), Icon, ui (LIVE, No. badge, swatch, stepper, toggle),
                         OptionPicker, Gallery, product and order helpers
  components/console/    StreamPanel, VideoPanel, CropImage, QuickListPanel, PublishedList
  pages/                 Login, LiveNow, Shows, ShowSetup, LiveConsole, ListAfter, AfterShow, Orders, OrderDetail,
                         Products, ProductEdit, StaffPage
e2e/                     Playwright tests
```

## Tests

`npm run test:e2e` starts hg-server (`go run`, fresh database, relay on, fake payments) and the dev
server, then Chromium runs two tests:

1. **`live-console.spec.ts`**: sign-in (wrong password, then right) → create a stream → YouTube
   link, host, 공개 예정, save → "미리 준비하는 상품은 없습니다" → read the SRT ingest URL from the API (no longer shown in 방송 준비) → 방송 시작 →
   an ffmpeg test broadcast connects with that URL → relay shows 수신 중 → capture with Space →
   drag to crop → price, colors, size, 수량 모름 → No.1 등록 → listed with ₩89,000 → pin → the
   colors just typed come back as suggestions → 방송 종료.
2. **`orders-after-stream.spec.ts`**: through the API, a stream that lists two products on air, three customer
   orders (two paid with the fake provider, one unpaid) and the end of the stream; then in the
   browser: the menu badge and 처리 필요 tab → a new order appears live → filter and search → one
   order through inspection photo, customs check, shipping, delivery and 구매 확정 with its history
   → another order canceled and refunded → 방송 후 정리 shows ₩238,000 from 2 orders → 계속 판매 →
   판매 기간 5일 → the recap text → 정보 입력 for the product missing a description: description,
   a spec, a photo, more stock for one color → the completion list is empty → the product filter →
   add a staff member and make them a manager.

Needs Go, psql, ffmpeg and PostgreSQL 18; the database in `HG_E2E_DATABASE_URL`
(default `postgres://hglobal:hglobal_dev@localhost:5432/hglobal_e2e`) is wiped at the start.
`HG_SCREENSHOT_DIR=/some/dir` saves screenshots of the screens.

## Production

`npm run build` builds the server-rendered app into `build/`. `npm start` serves it on port 3001
(`react-router-serve`). Set `HG_SERVER_URL` to hg-server so the session lookup runs there
(see `Dockerfile`). The browser still calls `/studio-api` and `/media` on Studio's origin; Caddy
forwards those to hg-server and proxies everything else to this process. See
[`../deploy/Caddyfile.example`](../deploy/Caddyfile.example). Set `HG_MEDIA_URL` and `HG_MEDIA_TOKEN` to reach hg-media on the internal network;
`/media-api` is served by this process, so Caddy needs no rule for it.

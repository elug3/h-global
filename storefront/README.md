# storefront

The H-Global customer website: shop what the live stream is selling, search the products on sale,
buy, follow the order to the door. Viewers watch the stream itself on YouTube. Korean, mobile first.
Server-rendered, so product links shared on KakaoTalk show a title, price and photo.

It talks only to hg-server's `/api`, typed from [`../api/openapi.yaml`](../api/openapi.yaml).
Screens follow the Figma page "스토어 리디자인 (2026-11)": boards A–J and the 3rd design memo.

## Screens

| Screen | Route | What it does |
|---|---|---|
| 라이브 | `/` | Banners that slide: during a stream the red LIVE banner (title, YouTube link, the item on air now with 바로 구매); a scheduled stream ("방송 예정으로 공개" in Studio); the brand banner. Two promotions (new this week, inspection). Then the stream's items with their No., newest first, or the products on sale when nothing is live. |
| 전체 상품 | `/products` | No banners. Search by title, price (ranges or typed), listing date (오늘, 7일, 30일 or typed), 품절 숨기기, sort (최신순, 낮은 가격순, 높은 가격순), 상품 더 보기. Every search is a link (`q`, `min`, `max`, `from`, `to`, `stock=1`, `sort`, `n`). Desktop: filters beside the results; phones: a filter bar and a bottom sheet. Recent searches stay on the device. |
| 상품 페이지 | `/products/:id` | Photos (thumbnails on desktop, swipe with dots on phones), badges, price, options (two-tone swatches, sizes), quantity, units left, 바로 구매 (a fixed bar on phones), the assurances, details and specs, inspection photos and video, delivery and returns, related products. Share tags (`og:*`) are in the server HTML. |
| 마이 | `/my` | My info (name, email; phone, address and customs code from the latest order) and my orders: counts by status and the latest three. Signed out goes to sign-in. |
| 로그인 / 회원가입 | `/login`, `/signup` | Email (D3). Buy now while signed out goes to sign-up showing the product, then back to it with the same choice. Kakao is shown as "곧 지원". |
| 주문/결제 | `/checkout/:id` | The 10-minute hold countdown, items, address with Kakao (Daum) postcode search, 개인통관고유부호 checked as you type (P + 12 digits), card or virtual account. The address is remembered on the device for the next order. |
| 테스트 결제 | `/pay/:paymentId` | Stands in for the card page while hg-server runs the **fake** provider (D2). With a real provider, checkout sends the buyer to the provider's page instead. |
| 결제 완료 / 입금 안내 | `/orders/:id/done` | Card: order number and what happens next. Virtual account: bank, account (copy), amount, deadline. |
| 내 주문 | `/orders` | Orders with status, tabs (전체 / 진행 중 / 완료), "검수 완료" notice, 입금 계좌 보기 and 주문 취소 while unpaid, 수령 확인 when delivered. |
| 주문 상세 | `/orders/:id` | Progress (결제 → 검수 → 통관 확인 → 배송 → 도착), inspection photos/video once inspection is done, tracking number, customs code (editable until staff check it), address, amounts, cancel (until inspection starts), receipt. |

Every page with the site header has the footer and, on phones, the tab bar (라이브 · 전체 상품 · 마이;
a red dot on 라이브 while a stream is on air). The footer's business details are the draft's
placeholders (`chrome.biz` in `app/i18n/ko.ts`): fill them in before launch.

Badges: 품절, 품절 임박 (5 or fewer left), 신상 (listed in the last 7 days), 검수 완료 (the product page,
when it has inspection photos).

Not yet: wishlist (the heart in the draft), reviews, 1:1 chat, stream reminders, pages for
배송 안내 / 교환·반품 / FAQ / terms, saved addresses on the account (kept on the device for now).
There is no cart: Buy now is the only way to buy.

## Run it

```bash
# 1. hg-server on :8080 (see ../hg-server/README.md), allowing this origin and the fake payments:
#    HG_ALLOWED_ORIGINS=http://localhost:3000 HG_DEV_ROUTES=true
# 2. storefront
cd storefront
npm install
npm run dev            # http://localhost:3000, forwards /api and /media to :8080
```

`HG_API_URL` is where hg-server is (default `http://localhost:8080`). The server-side loaders call
it directly with the visitor's cookie; the browser calls `/api` on the site's own origin.

| Script | Does |
|---|---|
| `npm run dev` | Development server (server rendering, hot reload, API proxy) |
| `npm run build` | Route types, type-check, build into `build/` |
| `npm start` | Run the built app (`react-router-serve`, port `PORT`, default 3000) |
| `npm run typecheck` | Route types and TypeScript only |
| `npm run gen:api` | Regenerate `app/api/schema.d.ts` from `../api/openapi.yaml` |
| `npm run test:e2e` | Browser test against a real hg-server (see below) |

## How it is built

- **React Router 8 in framework mode** (server rendering), **Vite 8**, **TypeScript 5.9**.
- **Data:** each route's `loader` runs on the server and calls hg-server with the visitor's cookie
  (`serverApi`), so signed-in pages render on the server too; 401 redirects to sign-in and back.
  Changes (sign-in, Buy now, paying, cancel) are made from the browser to `/api` on the same origin,
  so hg-server's HttpOnly session cookie is set and sent by the browser itself.
- **Text:** every Korean string is in `app/i18n/ko.ts`. Times are shown in Korea time.
- **Styles:** `app/styles.css`, tokens from the Figma "Store" variables (red is only for LIVE).
  Phones first; desktop layout from 1024px.

```
app/
  root.tsx, routes.ts      document, routes
  api/                     client.ts (browser and server clients), schema.d.ts (generated)
  i18n/ko.ts               all text
  lib/format.ts            ₩, dates and days in Korea time, customs code check
  lib/product.ts           badges: new, units left
  components/              ui (icons, badges, swatch, stepper), ItemCard, BuyPanel,
                           AddressForm (postcode search), FlowHeader
  routes/                  layout (header, footer, tab bar), home (라이브), products (전체 상품),
                           product, my, login, signup, checkout, test-pay, done, orders, order
e2e/                       Playwright test
```

## Test

`npm run test:e2e` starts hg-server (`go run`, fresh database, fake payments) and the dev server,
then Chromium on a phone-sized screen:

a stream is announced → the 라이브 tab's banner shows it → it goes live, staff list No.1 on air
(capture → quick listing) → the red banner shows No.1 with Buy now and the YouTube link → No.2 is
listed → it is the item on air, the list has both → No.1's page: a color must be chosen, 1 left →
Buy now while signed out → sign-up shows the product → back with the same color → checkout holds
it → address, a wrong customs code is caught → test payment approved → order `HG-YYMMDD-XXXXX`
paid → the ivory bag is sold out for another viewer, black is not → staff inspect → the buyer sees
the photo and can no longer cancel → shipped, delivered → 수령 확인 → 구매 확정 → No.2 by virtual
account with the saved address → account shown → cancelled from 내 주문 → 마이 shows the info from
the order and both orders → 전체 상품: search, the filter sheet (price, last 7 days), the address
keeps the filters → product HTML has `og:title` and `og:image` → desktop: live banner, filters
beside the results.

Needs Go, psql and PostgreSQL 18; the database in `HG_E2E_DATABASE_URL` (default
`postgres://hglobal:hglobal_dev@localhost:5432/hglobal_e2e`) is wiped at the start.
`HG_SCREENSHOT_DIR=/some/dir` saves screenshots.

## Production

`npm run build && npm start` (or the `Dockerfile`) behind the TLS proxy, with `/api`, `/media` and
`/hooks` going to hg-server on the same domain: see [`../deploy/Caddyfile.example`](../deploy/Caddyfile.example).
Set `HG_API_URL` to hg-server's internal address, and add the site's origin to hg-server's
`HG_ALLOWED_ORIGINS`.

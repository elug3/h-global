# Instruction: move H-Global Studio to React Router SSR

Migrate `hg-studio/` from a Vite single-page app to React Router 8 framework mode with server rendering, using `storefront/` as the working example. This task stops at the migration. Do not add the YouTube live lookup, and do not change `hg-server`.

## Why

Studio is a static browser app (`src/main.tsx` calls `createBrowserRouter`, `index.html` mounts it, production serves `dist/` and falls back to `index.html`). The next task queries YouTube from the staff app’s server process so the API key never ships in the browser. That process does not exist until Studio renders on a server. `hg-server` stays the CRUD API for shows and products.

## Keep these behaviors

- Routes and who is signed in stay the same. Unknown paths still land on `/live`.
- The live console (`/shows/:id/live`) and listing after the stream (`/shows/:id/list`) stay full screen, without the left rail. Every other signed-in page keeps the rail.
- The browser still calls `/studio-api` and `/media` on Studio’s own origin. The session cookie stays first-party. Dev forwards those paths to `HG_SERVER_URL` (default `http://localhost:8080`). Production Caddy keeps doing that in front of the app.
- Korean copy, layout, and CSS stay as they are. Page data that today loads with `useLoad` in the browser can keep loading in the browser. Do not convert every page to a server loader in this task.
- `npm run dev` listens on port 3001.

## Current routes to preserve

| URL | Screen | Shell |
|---|---|---|
| `/login` | `src/pages/Login.tsx` | none |
| `/live` | `src/pages/LiveNow.tsx` | rail |
| `/shows` | `src/pages/Shows.tsx` | rail |
| `/shows/:id/setup` | `src/pages/ShowSetup.tsx` | rail |
| `/shows/:id/after` | `src/pages/AfterShow.tsx` | rail |
| `/shows/:id/live` | `src/pages/LiveConsole.tsx` | full screen |
| `/shows/:id/list` | `src/pages/ListAfter.tsx` | full screen |
| `/orders`, `/orders/:id` | orders pages | rail |
| `/products`, `/products/:id` | product pages | rail |
| `/staff` | `src/pages/StaffPage.tsx` | rail, owner only |

## Target shape

Follow `storefront/` (React Router 8.5, `ssr: true`), with Studio’s source tree left under `src/`.

- Add the same server packages the storefront uses, at 8.5.0: `@react-router/dev`, `@react-router/node`, `@react-router/serve`, and `isbot`. Add `@types/node`.
- `react-router.config.ts` sets `ssr: true` and `appDirectory: "src"`.
- `vite.config.ts` uses the React Router plugin instead of `@vitejs/plugin-react`. Keep the port and the `/studio-api` and `/media` proxy. Proxy target remains `HG_SERVER_URL`.
- Scripts match the storefront: `dev` is `react-router dev`, `build` is `react-router typegen && tsc --noEmit && react-router build`, `start` is `react-router-serve ./build/server/index.js`, `typecheck` runs typegen before `tsc`.
- `src/root.tsx` replaces `index.html`: `lang="ko"`, document title `H-Global Studio`, the current viewport tag, `<Meta />`, `<Links />`, `<ScrollRestoration />`, `<Scripts />`, and the existing stylesheet. Desktop only; do not copy the storefront’s mobile viewport.
- `src/routes.ts` declares the table above. Delete `src/main.tsx` and `index.html`.
- `tsconfig.json` includes `src`, `.react-router/types/**/*`, and `react-router.config.ts`, with `types` including `node` and `vite/client`, `rootDirs` covering `.react-router/types`, and `noEmit: true`. Keep `strict`, `noUnusedLocals`, and `noUnusedParameters`.

Page modules need a default export so the route config can point at them. They are only imported from the old router, so replacing the named export with a default export is enough.

## Session

The server has to know who is signed in before it renders HTML. Today `RequireAuth` waits for `GET /studio-api/auth/me` in the browser and then redirects.

- Add `serverApi(request)` next to the browser client in `src/api/client.ts`, copying the storefront pattern: base URL `HG_SERVER_URL`, and the incoming `Cookie` header forwarded. The browser client stays same-origin with credentials.
- A server loader on the signed-in layout calls `/studio-api/auth/me`. A 401 redirects to `/login?next=` the requested path. Login itself has no session loader.
- The login form still `POST`s to same-origin `/studio-api/auth/login` from the browser, then navigates to `next` or `/live`, so the browser stores the HttpOnly cookie.
- Logout stays a browser call to `/studio-api/auth/logout`.
- The rail still shows the staff name, role, and owner-only 직원 link. Pass the staff record from the loader (outlet context or an updated auth context hydrated from loader data). Role checks stay `cs` < `manager` < `owner`.
- Remove the full-page “불러오는 중…” gate that exists only to hide pages before the client auth request returns.

Client navigations must keep running loaders on the Studio server. Do not put a secret, or a call that needs a secret, in a module the browser bundle can import.

## Production and tests

- Add `hg-studio/Dockerfile` in the storefront image’s shape: Node 22, `npm run build`, `react-router-serve`, port 3001, `HG_SERVER_URL` for server-side calls.
- In `deploy/Caddyfile.example`, the `studio.hglobal.example` site still sends `/studio-api/*` and `/media/*` to `hg-server`. Everything else reverse-proxies to the Studio Node process. Remove the static `root` / `try_files /index.html` block.
- Update `hg-studio/README.md` run and production sections to the new commands. Dev is still `npm install` then `npm run dev` on port 3001.
- `playwright.config.ts` currently starts `npx vite --port 3101`. Start `react-router dev` there instead, with `PORT=3101` and `HG_SERVER_URL` pointing at the e2e hg-server. Leave the hg-server command and the tests’ steps alone.

## Done when

- `npm run typecheck` passes.
- `npm run dev` serves the existing screens on port 3001, signed out visitors land on `/login`, and a signed-in owner can open 실시간, 히스토리, 주문, 상품, and 직원.
- The live console still has no left rail.
- `npm run test:e2e` passes against the e2e database (Go, psql, ffmpeg, PostgreSQL 18).
- The browser bundle does not contain `HG_SERVER_URL`’s value beyond the public dev proxy, and it contains no server-only module.

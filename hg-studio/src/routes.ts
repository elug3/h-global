import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  route("login", "pages/Login.tsx"),
  // hg-media through this server (staff session checked here), plan 5.5.
  route("media-api/shows/:id/*", "routes/media-api.ts"),
  route("media-api/ingest/*", "routes/media-ingest.ts"),
  route("media-api/youtube-key", "routes/media-youtube.ts"),
  // Signed-in pages. The session loader lives on this layout.
  layout("routes/signed-in.tsx", [
    // The live console and listing after the stream use the whole screen.
    route("shows/:id/live", "pages/LiveConsole.tsx"),
    route("shows/:id/list", "pages/ListAfter.tsx"),
    layout("components/Layout.tsx", [
      index("routes/to-live.tsx", { id: "home" }),
      route("live", "pages/LiveNow.tsx"),
      route("shows", "pages/Shows.tsx"),
      route("shows/:id/setup", "pages/ShowSetup.tsx"),
      route("shows/:id/after", "pages/AfterShow.tsx"),
      route("orders", "pages/Orders.tsx"),
      route("orders/:id", "pages/OrderDetail.tsx"),
      route("products", "pages/Products.tsx"),
      route("products/:id", "pages/ProductEdit.tsx"),
      route("staff", "pages/StaffPage.tsx"),
      route("*", "routes/to-live.tsx", { id: "not-found" }),
    ]),
  ]),
] satisfies RouteConfig;

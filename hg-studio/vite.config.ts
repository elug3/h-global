import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

// In development the browser talks to this server only; /studio-api and /media
// are forwarded to hg-server (HG_SERVER_URL). In production the TLS proxy
// (Caddy) does the same, so the staff session cookie stays first-party.
const server = process.env.HG_SERVER_URL ?? "http://localhost:8080";

export default defineConfig({
  plugins: [reactRouter()],
  server: {
    port: Number(process.env.PORT ?? 3001),
    proxy: {
      "/studio-api": { target: server, changeOrigin: false },
      // Not /media-api: that is this server's own route to hg-media.
      "^/media/": { target: server, changeOrigin: false },
    },
  },
});

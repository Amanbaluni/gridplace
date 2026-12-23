import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { buildTileBundleWithEtag, computeArtEtags, fetchTilePng, UpstreamError } from './worker/src/bundle.js';
import { parseUint, validateArtRect, validateTileCoord } from './worker/src/validate.js';

// Dev-only twin of the stats Worker (worker/src): `npm run dev` serves the same
// /art/... tile bundle from this machine, so stats work without deploying the
// Worker. Production builds never include this — Pages serves the real Worker
// via VITE_STATS_ORIGIN (src/services/artStatsConfig.js). Upstream validation
// matches the Worker exactly: status + PNG signature, non-PNG → 502.
function statsDevMiddleware() {
  const TILE_CACHE = "public, max-age=30, s-maxage=60"; // mirrors worker TILE_CACHE
  const fail = (res, status, message) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: message }));
  };
  const methodNotAllowed = (res) => {
    res.setHeader("Allow", "GET");
    return fail(res, 405, "method not allowed");
  };
  return {
    name: "gridplace-stats-dev",
    configureServer(server) {
      server.middlewares.use("/health", (req, res) => {
        if (req.method !== "GET") return methodNotAllowed(res);
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end(JSON.stringify({ ok: true, version: 2 }));
      });
      server.middlewares.use("/art", async (req, res, next) => {
        if (req.method !== "GET") return methodNotAllowed(res);
        const parts = (req.url ?? "").split("?")[0].split("/").filter(Boolean);
        if (parts.length !== 4) return next();
        const rect = validateArtRect(...parts.map(parseUint));
        if (!rect) return fail(res, 400, "invalid art rect");
        try {
          const since = new URL(req.url ?? "", "http://localhost").searchParams.get("since");
          if (since) {
            const [etag] = await computeArtEtags([rect]);
            if (since === etag) {
              res.statusCode = 304;
              res.setHeader("ETag", `"${etag}"`);
              res.setHeader("Cache-Control", TILE_CACHE);
              res.setHeader("Access-Control-Allow-Origin", "*");
              return res.end();
            }
          }
          const { bundle, etag } = await buildTileBundleWithEtag(rect);
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Cache-Control", TILE_CACHE);
          res.setHeader("ETag", `"${etag}"`);
          res.setHeader("Access-Control-Allow-Origin", "*");
          res.end(Buffer.from(bundle));
        } catch (err) {
          if (err instanceof UpstreamError) return fail(res, 502, "upstream tile fetch failed");
          console.error("dev twin /art failed:", err);
          return fail(res, 500, "internal error");
        }
      });
      server.middlewares.use("/hashes", async (req, res) => {
        if (req.method !== "GET") return methodNotAllowed(res);
        const url = new URL(req.url ?? "", "http://localhost");
        const raw = url.searchParams.get("r") ?? "";
        const rects = [];
        let totalTiles = 0;
        for (const piece of raw.split(";").filter(Boolean)) {
          const nums = piece.split(",").map(parseUint);
          const rect = nums.length === 4 ? validateArtRect(...nums) : null;
          if (!rect) return fail(res, 400, "invalid art rect");
          rects.push(rect);
          totalTiles += rect.tiles.length;
          if (totalTiles > 40) return fail(res, 400, "too many tiles");
        }
        if (!rects.length) return fail(res, 400, "no rects");
        try {
          const etags = await computeArtEtags(rects);
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "private, no-store");
          res.setHeader("Access-Control-Allow-Origin", "*");
          res.end(JSON.stringify({ etags }));
        } catch (err) {
          if (err instanceof UpstreamError) return fail(res, 502, "upstream tile fetch failed");
          console.error("dev twin /hashes failed:", err);
          return fail(res, 500, "internal error");
        }
      });
      server.middlewares.use("/tile", async (req, res, next) => {
        if (req.method !== "GET") return methodNotAllowed(res);
        const parts = (req.url ?? "").split("?")[0].split("/").filter(Boolean);
        if (parts.length !== 2) return next();
        const [tx, ty] = parts.map(parseUint);
        if (!validateTileCoord(tx, ty)) return fail(res, 400, "invalid tile coordinates");
        try {
          const bytes = await fetchTilePng(fetch, tx, ty);
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", TILE_CACHE);
          res.setHeader("Access-Control-Allow-Origin", "*");
          res.end(Buffer.from(bytes));
        } catch (err) {
          if (err instanceof UpstreamError) return fail(res, 502, "upstream tile fetch failed");
          console.error("dev twin /tile failed:", err);
          return fail(res, 500, "internal error");
        }
      });
    },
  };
}

// Frontend only: the board lives in the browser and the art is fetched straight from wplace.
// Preview can serve the production build with the same CSP as Pages (_headers) when
// GRIDPLACE_CSP=1, so a manually previewed build is protected exactly like the deployed
// one. Opt-in because the e2e harness injects <style> elements that style-src 'self'
// would block (and dev keeps no CSP: Vite injects styles). Keep in sync with _headers.
const PREVIEW_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: https://backend.wplace.live; connect-src 'self' https://gridplace-tile-proxy.gridplace-stats.workers.dev; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export default defineConfig({
    ...(process.env.GRIDPLACE_CSP ? { preview: { headers: { "Content-Security-Policy": PREVIEW_CSP } } } : {}),
    plugins: [react(), tailwindcss(), statsDevMiddleware()],
    resolve: {
        alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
});

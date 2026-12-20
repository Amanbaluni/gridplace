import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { buildTileBundle, fetchTilePng, UpstreamError } from './worker/src/bundle.js';
import { parseUint, validateArtRect, validateTileCoord } from './worker/src/validate.js';

// Dev-only twin of the stats Worker (worker/src): `npm run dev` serves the same
// /art/... tile bundle from this machine, so stats work without deploying the
// Worker. Production builds never include this — Pages serves the real Worker
// via VITE_STATS_ORIGIN (src/services/artStatsConfig.js). Upstream validation
// matches the Worker exactly: status + PNG signature, non-PNG → 502.
function statsDevMiddleware() {
  const fail = (res, status, message) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: message }));
  };
  return {
    name: "gridplace-stats-dev",
    configureServer(server) {
      server.middlewares.use("/art", async (req, res, next) => {
        const parts = (req.url ?? "").split("?")[0].split("/").filter(Boolean);
        if (parts.length !== 4) return next();
        const rect = validateArtRect(...parts.map(parseUint));
        if (!rect) return fail(res, 400, "invalid art rect");
        try {
          const bundle = await buildTileBundle(rect);
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Access-Control-Allow-Origin", "*");
          res.end(Buffer.from(bundle));
        } catch (err) {
          if (err instanceof UpstreamError) return fail(res, 502, "upstream tile fetch failed");
          throw err;
        }
      });
      server.middlewares.use("/tile", async (req, res, next) => {
        const parts = (req.url ?? "").split("?")[0].split("/").filter(Boolean);
        if (parts.length !== 2) return next();
        const [tx, ty] = parts.map(parseUint);
        if (!validateTileCoord(tx, ty)) return fail(res, 400, "invalid tile coordinates");
        try {
          const bytes = await fetchTilePng(fetch, tx, ty);
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Access-Control-Allow-Origin", "*");
          res.end(Buffer.from(bytes));
        } catch (err) {
          if (err instanceof UpstreamError) return fail(res, 502, "upstream tile fetch failed");
          throw err;
        }
      });
    },
  };
}

// Frontend only: the board lives in the browser and the art is fetched straight from wplace.
export default defineConfig({
    plugins: [react(), tailwindcss(), statsDevMiddleware()],
    resolve: {
        alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
});

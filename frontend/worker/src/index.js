// Gridplace stats tile proxy (Cloudflare Worker, no dependencies).
// Serves readable wplace tiles to the art-stats path only — board display keeps
// loading tiles directly in the browser. See frontend/src/services/artStats.js.

import { buildTileBundle, fetchTilePng, UpstreamError } from "./bundle.js";
import { parseUint, validateArtRect, validateTileCoord } from "./validate.js";

const CORS = { "Access-Control-Allow-Origin": "*" };
const TILE_CACHE = "public, max-age=30, s-maxage=60";

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra },
  });
}

async function handleArt(segments) {
  const [originX, originY, width, height] = segments.map(parseUint);
  const rect = validateArtRect(originX, originY, width, height);
  if (!rect) return json({ error: "invalid art rect" }, 400);
  try {
    const bundle = await buildTileBundle(rect);
    return new Response(bundle, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": TILE_CACHE,
        ...CORS,
      },
    });
  } catch (err) {
    if (err instanceof UpstreamError) return json({ error: "upstream tile fetch failed" }, 502);
    throw err;
  }
}

async function handleTile(segments) {
  const [tx, ty] = segments.map(parseUint);
  if (!validateTileCoord(tx, ty)) return json({ error: "invalid tile coordinates" }, 400);
  try {
    const bytes = await fetchTilePng(fetch, tx, ty);
    return new Response(bytes, {
      headers: { "Content-Type": "image/png", "Cache-Control": TILE_CACHE, ...CORS },
    });
  } catch (err) {
    if (err instanceof UpstreamError) return json({ error: "upstream tile fetch failed" }, 502);
    throw err;
  }
}

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const parts = pathname.split("/").filter(Boolean);
    if (request.method === "GET" && parts.length === 1 && parts[0] === "health") {
      return json({ ok: true });
    }
    if (request.method !== "GET") return json({ error: "method not allowed" }, 405);
    if (parts[0] === "art" && parts.length === 5) return handleArt(parts.slice(1));
    if (parts[0] === "tile" && parts.length === 3) return handleTile(parts.slice(1));
    return json({ error: "not found" }, 404);
  },
};

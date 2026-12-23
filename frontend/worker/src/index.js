// Gridplace stats tile proxy (Cloudflare Worker, no dependencies).
// Serves readable wplace tiles to the art-stats path only — board display keeps
// loading tiles directly in the browser. See frontend/src/services/artStats.js.
// Also serves /hashes: composite per-art change fingerprints (ETag composites
// over tile HEADs) so the client can poll many arts in one invocation and only
// pull full bundles for arts whose tiles actually changed.

import { buildTileBundleWithEtag, computeArtEtags, fetchTilePng, UpstreamError } from "./bundle.js";
import { parseUint, validateArtRect, validateTileCoord } from "./validate.js";

const CORS = { "Access-Control-Allow-Origin": "*" };
const TILE_CACHE = "public, max-age=30, s-maxage=60";
// One /hashes invocation HEADs at most this many tiles (Workers Free allows
// 50 subrequests per invocation; stay under it with headroom).
const MAX_HASH_TILES = 40;

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra },
  });
}

const quotedEtag = (hex) => `"${hex}"`;

async function handleArt(request, segments) {
  const [originX, originY, width, height] = segments.map(parseUint);
  const rect = validateArtRect(originX, originY, width, height);
  if (!rect) return json({ error: "invalid art rect" }, 400);
  try {
    // Conditional fetch via ?since=<etag> (query param, not If-None-Match:
    // a custom request header would preflight, and response headers are not
    // readable cross-origin without an expose grant). A match against the
    // HEAD-composited fingerprint proves the tiles are unchanged.
    const since = new URL(request.url).searchParams.get("since");
    if (since) {
      const [etag] = await computeArtEtags([rect]);
      if (since === etag) {
        return new Response(null, {
          status: 304,
          headers: { ETag: quotedEtag(etag), "Cache-Control": TILE_CACHE, ...CORS },
        });
      }
    }
    const { bundle, etag } = await buildTileBundleWithEtag(rect);
    return new Response(bundle, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": TILE_CACHE,
        ETag: quotedEtag(etag),
        ...CORS,
      },
    });
  } catch (err) {
    if (err instanceof UpstreamError) return json({ error: "upstream tile fetch failed" }, 502);
    console.error("art handler failed:", err);
    return json({ error: "internal error" }, 500);
  }
}

// GET /hashes?r=ox,oy,w,h;ox,oy,w,h;… — one fingerprint per rect, aligned with
// the request order. Rects are validated exactly like /art; the total tile
// count is capped to the per-invocation subrequest budget.
async function handleHashes(url) {
  const raw = url.searchParams.get("r") ?? "";
  const rects = [];
  let totalTiles = 0;
  for (const piece of raw.split(";").filter(Boolean)) {
    const nums = piece.split(",").map(parseUint);
    const rect = nums.length === 4 ? validateArtRect(...nums) : null;
    if (!rect) return json({ error: "invalid art rect" }, 400);
    rects.push(rect);
    totalTiles += rect.tiles.length;
    if (totalTiles > MAX_HASH_TILES) return json({ error: "too many tiles" }, 400);
  }
  if (!rects.length) return json({ error: "no rects" }, 400);
  try {
    const etags = await computeArtEtags(rects);
    return json({ etags }, 200, { "Cache-Control": "private, no-store" });
  } catch (err) {
    if (err instanceof UpstreamError) return json({ error: "upstream tile fetch failed" }, 502);
    console.error("hashes handler failed:", err);
    return json({ error: "internal error" }, 500);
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
    console.error("tile handler failed:", err);
    return json({ error: "internal error" }, 500);
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (request.method === "GET" && parts.length === 1 && parts[0] === "health") {
      // Contract version: the client checks this once so a frontend deployed ahead of
      // this Worker fails loudly (surfaced notice) instead of polling 404s silently.
      return json({ ok: true, version: 2 });
    }
    if (request.method !== "GET") return json({ error: "method not allowed" }, 405, { Allow: "GET" });
    // Speed bump against naive quota-burning loops: browser fetches always carry
    // Origin (cross-origin) or Referer; header-less clients (curl defaults) do not.
    // Forges trivially, so this is not abuse-proofing — the real fix is a custom
    // domain with zone rate limiting (workers.dev cannot be WAF'd).
    if ((parts[0] === "art" || parts[0] === "hashes" || parts[0] === "tile")
      && !request.headers.get("Origin") && !request.headers.get("Referer")) {
      return json({ error: "origin required" }, 403);
    }
    if (parts[0] === "art" && parts.length === 5) return handleArt(request, parts.slice(1));
    if (parts[0] === "hashes" && parts.length === 1) return handleHashes(url);
    if (parts[0] === "tile" && parts.length === 3) return handleTile(parts.slice(1));
    return json({ error: "not found" }, 404);
  },
};

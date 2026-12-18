// Tile-bundle assembly for the stats proxy: fetch the tiles intersecting one art
// rect from wplace's backend and concatenate them behind a small JSON manifest.
// No decoding anywhere — CPU stays near zero, which is what makes the Workers
// Free 10 ms CPU budget a non-issue. Shared by the Worker (src/index.js) and the
// Vite dev middleware (vite.config.js) so dev and production speak identical wire
// format. The app-side parser lives in frontend/src/services/artStats.js.

import { validateArtRect } from "./validate.js";

export const TILE_SEASON = "s0"; // pinned against tileService.TILE_URL by tests/stats.mjs
export const TILE_HOST = "https://backend.wplace.live";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// 1x1 fully transparent PNG, substituted for upstream 404 tiles so the client
// treats the crop as unpainted instead of failing the whole check.
const TRANSPARENT_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

export function transparentPngBytes() {
  return Uint8Array.from(atob(TRANSPARENT_PNG_B64), (c) => c.charCodeAt(0));
}

export function isPng(bytes) {
  return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

export class UpstreamError extends Error {
  constructor(message) {
    super(message);
    this.name = "UpstreamError";
  }
}

// Fetches one tile PNG. Upstream 404 → the transparent substitute. Any other
// non-200, a non-PNG content type, or a bad signature (e.g. a bot-challenge
// HTML page) is an UpstreamError — challenge bytes must never enter a bundle.
export async function fetchTilePng(fetchImpl, tx, ty) {
  const url = `${TILE_HOST}/files/${TILE_SEASON}/tiles/${tx}/${ty}.png`;
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { Accept: "image/png", "User-Agent": "GridplaceStatsProxy/1.0" },
    });
  } catch (err) {
    throw new UpstreamError(`tile fetch failed for ${tx}/${ty}: ${err.message}`);
  }
  if (res.status === 404) return transparentPngBytes();
  if (!res.ok) throw new UpstreamError(`tile ${tx}/${ty} upstream status ${res.status}`);
  const type = res.headers?.get?.("content-type") ?? "";
  if (type && !type.includes("image/png")) {
    throw new UpstreamError(`tile ${tx}/${ty} upstream content-type ${type}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!isPng(bytes)) throw new UpstreamError(`tile ${tx}/${ty} upstream body is not a PNG`);
  return bytes;
}

// Builds the wire bundle for a validated rect: 4-byte BE manifest length +
// UTF-8 JSON {v:1, tiles:[{tx,ty,bytes}]} + concatenated PNG bodies in order.
export async function buildTileBundle(rect, fetchImpl = fetch) {
  const checked = validateArtRect(rect.originX, rect.originY, rect.width, rect.height);
  if (!checked) throw new UpstreamError("invalid art rect");
  const bodies = await fetchTilesBatched(checked.tiles, fetchImpl);
  const manifest = JSON.stringify({
    v: 1,
    tiles: checked.tiles.map((t, i) => ({ tx: t.tx, ty: t.ty, bytes: bodies[i].length })),
  });
  const manifestBytes = new TextEncoder().encode(manifest);
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, manifestBytes.length);
  const total = head.length + manifestBytes.length + bodies.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  out.set(head, at); at += head.length;
  out.set(manifestBytes, at); at += manifestBytes.length;
  for (const body of bodies) { out.set(body, at); at += body.length; }
  return out;
}

// At most 6 upstream fetches in flight (also the Workers simultaneous-connections
// limit), preserving row-major order.
async function fetchTilesBatched(tiles, fetchImpl) {
  const bodies = new Array(tiles.length);
  let next = 0;
  async function pump() {
    while (next < tiles.length) {
      const i = next++;
      bodies[i] = await fetchTilePng(fetchImpl, tiles[i].tx, tiles[i].ty);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, tiles.length) }, pump));
  return bodies;
}

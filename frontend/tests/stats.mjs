import { TILE_HOST, TILE_URL } from "../src/services/tileService.js";
import { STATS_ORIGIN, statsEnabled } from "../src/services/artStatsConfig.js";
import {
  PALETTE_ALL, PALETTE_CURRENT, PALETTE_VERSION,
  TRANSPARENT_INDEX, buildRgbLookup, paletteHex, rgbKey,
} from "../src/board/model/wplacePalette.js";
import { TILE_SIZE as LIMITS_TILE_SIZE } from "../src/board/model/limits.js";
import { createAggregator, parseTileBundle } from "../src/services/artStats.js";
import { createLabSnapper, createWplaceQuantizer, srgbToLab } from "../src/services/templateSnap.js";
import { artCenterLatLng, latLngToPixel } from "../src/board/model/location.js";
import { TILE_SEASON, buildTileBundle, buildTileBundleWithEtag, computeArtEtags, compositeEtag, fetchTilePng, transparentPngBytes, isPng } from "../worker/src/bundle.js";
import { TILE_SIZE as WORKER_TILE_SIZE, validateArtRect, validateTileCoord } from "../worker/src/validate.js";
import { rgbaPng, solidPng, tileBundlePng } from "../e2e/png.mjs";
import { createBoardFile, parseBoardFile } from "../src/services/boardFile.js";
import { decodeStatsTemplates, encodeStatsEntry } from "../src/services/statsTransfer.js";

// Snapped-store tests need the memory fallback (no indexedDB in Node) and a
// minimal window for its persistence import.
globalThis.window = globalThis.window ?? {
  localStorage: {
    _m: new Map(),
    getItem(k) { return this._m.get(k) ?? null; },
    setItem(k, v) { this._m.set(k, v); },
    removeItem(k) { this._m.delete(k); },
  },
  sessionStorage: { getItem: () => null, removeItem: () => {} },
  addEventListener: () => {},
  location: { pathname: "/", reload: () => {} },
};
globalThis.document = globalThis.document ?? { addEventListener: () => {}, documentElement: { style: {} } };
const { getSnapped, putSnapped, geometryKeyOf } = await import("../src/services/snappedStore.js");

let passed = 0, failed = 0;
const ok = (value, name) => {
  if (value) passed++;
  else { failed++; console.error(`  FAIL: ${name}`); }
};
const eq = (a, b, name) => ok(a === b, `${name} (got ${a}, want ${b})`);
const near = (a, b, tol, name) => ok(Math.abs(a - b) <= tol, `${name} (got ${a}, want ~${b})`);

console.log("== palette ==");
eq(new Set(PALETTE_ALL.map((c) => rgbKey(c[0], c[1], c[2]))).size, PALETTE_ALL.length, "palette colours unique");
ok(PALETTE_ALL.length > 0 && PALETTE_ALL.length < TRANSPARENT_INDEX, "palette indices fit below the transparent sentinel");
eq(PALETTE_CURRENT.length, 63, "current palette has bundle indices 1..63");
ok(typeof PALETTE_VERSION === "string" && PALETTE_VERSION.length > 0, "palette version stamped");
eq(paletteHex(buildRgbLookup().get(rgbKey(255, 255, 255))), "#ffffff", "lookup finds white");
eq(buildRgbLookup().get(rgbKey(1, 2, 3)), undefined, "unknown RGB misses the lookup");

console.log("== colour math + snappers ==");
{
  const [lw, aw, bw] = srgbToLab(255, 255, 255);
  near(lw, 100, 0.5, "white L=100"); near(aw, 0, 0.5, "white a=0"); near(bw, 0, 0.5, "white b=0");
  const [lk, ak, bk] = srgbToLab(0, 0, 0);
  near(lk, 0, 0.5, "black L=0"); near(ak, 0, 0.5, "black a=0"); near(bk, 0, 0.5, "black b=0");
  const [lr, ar, br] = srgbToLab(255, 0, 0);
  near(lr, 53.24, 1, "red L"); near(ar, 80.09, 1.5, "red a"); near(br, 67.2, 1.5, "red b");
}
const idxOf = (hex) => PALETTE_ALL.findIndex((c) => paletteHex(PALETTE_ALL.indexOf(c)) === hex);
const WHITE = idxOf("#ffffff");
const BLACK = idxOf("#000000");
ok(WHITE >= 0 && BLACK >= 0 && WHITE !== BLACK, "white/black in palette");
{
  const snap = createLabSnapper([WHITE, BLACK]);
  eq(snap(255, 255, 255), WHITE, "lab snap: white");
  eq(snap(0, 0, 0), BLACK, "lab snap: black");
  eq(snap(128, 128, 128), WHITE, "lab snap: mid grey nearer white in Lab");
  eq(snap(255, 255, 255), WHITE, "lab snap cache stable");
  const snapRgb = createLabSnapper([WHITE, BLACK], "rgb");
  eq(snapRgb(10, 10, 10), BLACK, "rgb-metric snap: near-black");
  const noDither = createWplaceQuantizer([WHITE, BLACK], { dither: false, width: 4 }).snap;
  eq(noDither(128, 128, 128), createLabSnapper([WHITE, BLACK])(128, 128, 128), "wplace snap without dither equals LAB snap");
  const dithered = createWplaceQuantizer([WHITE, BLACK], { dither: true, width: 4 }).snap;
  eq(dithered(128, 128, 128, 3, 5), dithered(128, 128, 128, 3, 5), "dither snap deterministic");
  let varies = false;
  for (let v = 90; v <= 170 && !varies; v++) {
    const seen = new Set();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) seen.add(dithered(v, v, v, x, y));
    if (seen.size > 1) varies = true;
  }
  ok(varies, "dither snap varies by position near the threshold");
}

console.log("== aggregation core ==");
{
  // 4x2 target: [W B T W] / [B W B T]  (T = transparent sentinel)
  const indices = new Uint8Array([
    WHITE, BLACK, TRANSPARENT_INDEX, WHITE,
    BLACK, WHITE, BLACK, TRANSPARENT_INDEX,
  ]);
  const palette = [WHITE, BLACK];
  const needed = new Uint32Array([3, 3]);
  const agg = createAggregator({ width: 4, height: 2, indices, palette, needed });
  const rgba = (px) => {
    const out = new Uint8ClampedArray(px.length * 4);
    px.forEach((c, i) => { out.set(c, i * 4); });
    return out;
  };
  // left crop (2x2): W->W done, B->W wrong, B->transparent unpainted, W->W done
  agg.addCrop(0, 0, 2, 2, rgba([
    [255, 255, 255, 255], [255, 255, 255, 255],
    [0, 0, 0, 0], [255, 255, 255, 255],
  ]));
  // right crop (2x2): T excluded, W->unknown(1,2,3) incorrect, W->B wrong, T excluded
  agg.addCrop(2, 0, 2, 2, rgba([
    [255, 0, 0, 255], [1, 2, 3, 255],
    [255, 255, 255, 255], [0, 0, 0, 255],
  ]));
  const r = agg.result();
  eq(r.targetPixels, 6, "target pixels exclude transparent template");
  eq(r.completed, 2, "completed count");
  eq(r.incorrect, 3, "incorrect count (wrong + unknown)");
  eq(r.unpainted, 1, "unpainted count");
  eq(r.completed + r.incorrect + r.unpainted, r.targetPixels, "categories sum to target");
  const byId = new Map(r.perColor.map((c) => [c.id, c]));
  eq(byId.get(WHITE).needed, 3, "white needed");
  eq(byId.get(WHITE).done, 2, "white done");
  eq(byId.get(WHITE).remaining, 1, "white remaining");
  eq(byId.get(BLACK).remaining, 3, "black remaining (all unpainted/wrong)");
}

console.log("== art centre lat/lng (wplace map link) ==");
{
  const art = { tx: 1464, ty: 854, px: 320, py: 87, width: 57, height: 65 };
  const { lat, lng } = artCenterLatLng(art);
  const back = latLngToPixel(lat, lng);
  near(back.x, 1464 * 1000 + 320 + 57 / 2, 1, "centre round-trips x");
  near(back.y, 854 * 1000 + 87 + 65 / 2, 1, "centre round-trips y");
  ok(Math.abs(lat) <= 85.0511 && Math.abs(lng) <= 180, "centre within map bounds");
}

console.log("== snapped store (memory fallback) ==");
{
  const art = { _id: "art1", tx: 10, ty: 20, px: 3, py: 4, width: 2, height: 2 };
  const record = await putSnapped(art, {
    indices: new Uint8Array([WHITE, BLACK, TRANSPARENT_INDEX, WHITE]),
    palette: [WHITE, BLACK],
    needed: new Uint32Array([2, 1]),
    algorithm: "lab-v1",
    paletteVersion: PALETTE_VERSION,
    settings: {},
  });
  eq(record.key, "art1", "record keyed by art id");
  const got = await getSnapped(art);
  eq(got?.indices?.[0], WHITE, "round-trip indices");
  const restored = { ...art, _id: "art-restored" };
  const adopted = await getSnapped({ ...restored, _id: "art-restored" });
  eq(adopted?.key, "art-restored", "geometry adoption re-keys the record");
  eq(geometryKeyOf(art), "10,20,3,4,2,2", "geometry key shape");
}

console.log("== worker bundle + validators ==");
{
  ok(validateArtRect(0, 0, 2048, 2048), "max rect valid");
  eq(validateArtRect(0, 0, 2049, 10), null, "oversize rejected");
  eq(validateArtRect(2048000 - 10, 0, 11, 10), null, "rect past canvas edge rejected");
  ok(validateArtRect(2048000 - 10, 0, 10, 10), "rect flush to edge valid");
  eq(validateArtRect(1.5, 0, 10, 10), null, "non-integer rejected");
  ok(validateTileCoord(0, 2047) && !validateTileCoord(2048, 0) && !validateTileCoord(-1, 0), "tile coord bounds");
  eq(TILE_SEASON, TILE_URL(7, 9).match(/\/files\/(s\d+)\//)?.[1], "worker season literal pinned to TILE_URL");
  eq(WORKER_TILE_SIZE, LIMITS_TILE_SIZE, "worker TILE_SIZE pinned to limits.js");
  ok(isPng(transparentPngBytes()), "transparent substitute is a PNG");

  const pngA = solidPng(1000, 1000, [255, 255, 255]);
  const pngB = solidPng(1000, 1000, [10, 20, 30]);
  const seen = [];
  const mockFetch = async (url) => {
    seen.push(url);
    if (url.endsWith("/5/6.png")) return new Response(null, { status: 404 });
    if (url.endsWith("/7/6.png")) return new Response("<html>challenge</html>", { status: 200, headers: { "Content-Type": "text/html" } });
    const body = url.endsWith("/6/6.png") ? pngB : pngA;
    return new Response(body, { headers: { "Content-Type": "image/png", ETag: '"mock-tile"', "Content-Length": String(body.length) } });
  };
  const bundle = await buildTileBundle({ originX: 6000, originY: 6000, width: 1000, height: 1000 }, mockFetch);
  const tiles = parseTileBundle(bundle);
  eq(tiles.length, 1, "bundle has the one tile");
  eq(tiles[0].bytes.length, pngB.length, "first tile bytes round-trip");
  ok(seen.every((u) => u.startsWith(`${TILE_HOST}/files/${TILE_SEASON}/tiles/`)), "upstream urls use TILE_HOST/season");
  let rejected = false;
  try {
    await fetchTilePng(mockFetch, 7, 6);
  } catch { rejected = true; }
  ok(rejected, "non-PNG upstream body rejected");
  const substituted = await fetchTilePng(mockFetch, 5, 6);
  ok(isPng(substituted) && substituted.length === transparentPngBytes().length, "404 tile substituted transparent");
  const fixture = tileBundlePng([{ tx: 1, ty: 2, png: pngB }]);
  eq(parseTileBundle(fixture)[0].tx, 1, "e2e fixture bundle parses with same format");

  // Change fingerprints: the bundle's ETag (from GETs) must equal the HEAD-only
  // fingerprint for the same tile versions, and must move when a tile moves.
  const etagFetch = (version) => async (url, init) => {
    if (url.endsWith("/5/6.png")) return new Response(null, { status: 404 });
    const etag = `"${url.endsWith("/6/6.png") ? "tile6" : "other"}-${version}"`;
    if (init?.method === "HEAD") return new Response(null, { headers: { ETag: etag, "Content-Length": String(pngA.length) } });
    return new Response(pngA, { headers: { "Content-Type": "image/png", ETag: etag, "Content-Length": String(pngA.length) } });
  };
  const rect66 = validateArtRect(6000, 6000, 1000, 1000);
  const withEtag = await buildTileBundleWithEtag({ originX: 6000, originY: 6000, width: 1000, height: 1000 }, etagFetch("v1"));
  eq(parseTileBundle(withEtag.bundle).length, 1, "etag bundle keeps the wire format");
  const [headEtag] = await computeArtEtags([rect66], etagFetch("v1"));
  eq(withEtag.etag, headEtag, "bundle etag matches the HEAD fingerprint");
  const [movedEtag] = await computeArtEtags([rect66], etagFetch("v2"));
  ok(movedEtag !== headEtag, "fingerprint moves when a tile version moves");
  const [missingEtag] = await computeArtEtags([validateArtRect(5000, 6000, 1000, 1000)], etagFetch("v1"));
  eq(missingEtag, await compositeEtag(["5,6:404"]), "404 tile fingerprints as the substitute marker");
  eq(await compositeEtag(["6,6:x"]), await compositeEtag(["6,6:x"]), "composite is stable for identical parts");
}

console.log("== stats transfer (export encoding) ==");
{
  const record = {
    geometry: { tx: 1, ty: 2, px: 3, py: 4, width: 2, height: 2 },
    width: 2, height: 2,
    indices: new Uint8Array([WHITE, BLACK, TRANSPARENT_INDEX, WHITE]),
    palette: [WHITE, BLACK],
    needed: new Uint32Array([2, 1]),
    algorithm: "wplace-v1",
    paletteVersion: PALETTE_VERSION,
    settings: { dithering: true },
  };
  const entry = await encodeStatsEntry(record);
  ok(entry.encoding === "gzip" || entry.encoding === "raw", "entry encodes (gzip preferred, raw fallback)");
  const [round] = await decodeStatsTemplates([entry]);
  ok(round && [...round.snapped.indices].join() === [...record.indices].join(), "encode/decode round-trips indices");
  eq(round.snapped.needed[0], 2, "round-trip needed counts");

  const tampered = { ...entry, needed: [9, 9] };
  eq((await decodeStatsTemplates([tampered])).length, 0, "needed-sum mismatch drops the entry");

  // Board-file level: valid entries survive, junk entries drop individually,
  // and a file without the field parses as no templates.
  const art = { _id: "a1", name: "T", tx: 1, ty: 2, px: 3, py: 4, width: 2, height: 2 };
  const text = createBoardFile({
    arts: [art], layout: null, ratio: null,
    statsTemplates: [entry, { geometry: { tx: 9, ty: 9, px: 0, py: 0, width: 2, height: 2 }, palette: [0], needed: [4], algorithm: "wplace-v1", paletteVersion: "x", encoding: "raw", indices: "AAAA" }, { ...entry, algorithm: "nope" }],
  });
  const parsed = parseBoardFile(text);
  eq(parsed.statsTemplates.length, 1, "only the valid template entry survives parsing");
  eq(parseBoardFile(createBoardFile({ arts: [art], layout: null, ratio: null })).statsTemplates.length, 0, "no templates field -> empty list");
}

console.log("== config ==");
eq(STATS_ORIGIN, null, "no env in Node -> stats disabled (null)");
eq(statsEnabled, false, "statsEnabled false in Node");

console.log(`\n${passed} stats checks passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exitCode = 1;

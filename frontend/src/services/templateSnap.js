// Snap a .wplace template image to wplace palette indices (the stats target).
//
// Two generators behind one interface, to be evaluated against wplace's own
// displayed % before either is trusted as final (plan §5):
//   lab-v1     — nearest palette colour (Euclidean Lab, or RGB for non-lab
//                colorMetric), cached per unique RGB. Simple baseline.
//   wplace-v1  — replication of wplace's actual quantiser: nearest palette
//                colour by the file's own metric (lab = CIE94-style distance,
//                ciede2000, compuphase weighted-RGB), Floyd–Steinberg error
//                diffusion when the file's dithering is on, candidate set
//                resolved from colorPaletteMode, nearest-neighbour floor
//                scaling from source size to canvas rect. Reverse-engineered
//                from wplace's client bundle + processing worker (2026-12-18);
//                fidelity vs the live site's % is still gated on owner
//                readings (§5), so treat its numbers as a strong replica,
//                not a proven identical copy.
//
// Output indices are master palette indices (wplacePalette.PALETTE_ALL), with
// TRANSPARENT_INDEX for source alpha < 16. Work is row-stripped and yields to
// the event loop between strips, so importing a 2048px photo never blocks the
// tab for more than one strip at a time.
//
// This module (with artStats.js) is the ONLY place getImageData is allowed:
// its canvases are fed exclusively by same-origin template dataUrls and
// Worker-proxied readable tile blobs, never by tainted board tiles. See the
// carve-out in AGENTS.md / features/change-tracker.md.

import {
  PALETTE_ALL, PALETTE_VERSION, TRANSPARENT_INDEX, rgbKey,
} from "../board/model/wplacePalette.js";
import { SNAP_ALGORITHMS, DEFAULT_SNAP_ALGORITHM } from "./snapAlgorithms.js";

export { SNAP_ALGORITHMS, DEFAULT_SNAP_ALGORITHM };
export const STRIP_ROWS = 128;

// --- colour math (pure, Node-testable) ------------------------------------

export function srgbToLab(r, g, b) {
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

// wplace's "lab" distance: CIE94-style with sample-chroma denominators.
export function lab94Distance(lab1, lab2) {
  const dL = lab1[0] - lab2[0];
  const da = lab1[1] - lab2[1];
  const db = lab1[2] - lab2[2];
  const c1 = Math.hypot(lab1[1], lab1[2]);
  const c2 = Math.hypot(lab2[1], lab2[2]);
  const dC = c1 - c2;
  const dH = Math.sqrt(Math.max(0, da * da + db * db - dC * dC));
  const t1 = dC / (1 + 0.045 * c1);
  const t2 = dH / (1 + 0.015 * c1);
  return Math.sqrt(dL * dL + t1 * t1 + t2 * t2);
}

export function ciede2000Squared(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = a1 * (1 + G);
  const a2p = a2 * (1 + G);
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1p = C1p === 0 ? 0 : (Math.atan2(b1, a1p) * 180) / Math.PI < 0 ? ((Math.atan2(b1, a1p) * 180) / Math.PI) + 360 : (Math.atan2(b1, a1p) * 180) / Math.PI;
  const h2p = C2p === 0 ? 0 : (Math.atan2(b2, a2p) * 180) / Math.PI < 0 ? ((Math.atan2(b2, a2p) * 180) / Math.PI) + 360 : (Math.atan2(b2, a2p) * 180) / Math.PI;
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp;
  if (C1p * C2p === 0) dhp = 0;
  else if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
  else if (h2p - h1p > 180) dhp = h2p - h1p - 360;
  else dhp = h2p - h1p + 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * Math.PI) / 360);
  const Lbar = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp;
  if (C1p * C2p === 0) hbarp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
  else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
  else hbarp = (h1p + h2p - 360) / 2;
  const T = 1
    - 0.17 * Math.cos(((hbarp - 30) * Math.PI) / 180)
    + 0.24 * Math.cos((2 * hbarp * Math.PI) / 180)
    + 0.32 * Math.cos(((3 * hbarp + 6) * Math.PI) / 180)
    - 0.20 * Math.cos(((4 * hbarp - 63) * Math.PI) / 180);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbar - 50) ** 2) / Math.sqrt(20 + (Lbar - 50) ** 2);
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin((2 * dTheta * Math.PI) / 180) * Rc;
  const tL = dLp / Sl;
  const tC = dCp / Sc;
  const tH = dHp / Sh;
  return tL * tL + tC * tC + tH * tH + Rt * tC * tH;
}

export function compuphaseSquared(r1, g1, b1, r2, g2, b2) {
  const rm = (r1 + r2) / 2;
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}

function paletteLabs(ids) {
  return ids.map((id) => srgbToLab(PALETTE_ALL[id][0], PALETTE_ALL[id][1], PALETTE_ALL[id][2]));
}

function nearestLab(lab, labs, ids) {
  let best = ids[0];
  let bd = Infinity;
  for (let i = 0; i < labs.length; i++) {
    const dl = lab[0] - labs[i][0];
    const da = lab[1] - labs[i][1];
    const db = lab[2] - labs[i][2];
    const d = dl * dl + da * da + db * db;
    if (d < bd) { bd = d; best = ids[i]; }
  }
  return best;
}

function nearestRgb(r, g, b, ids) {
  let best = ids[0];
  let bd = Infinity;
  for (const id of ids) {
    const c = PALETTE_ALL[id];
    const dr = r - c[0], dg = g - c[1], db = b - c[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) { bd = d; best = id; }
  }
  return best;
}

// Pure per-pixel snappers (no DOM) — the Node tests drive these directly.
export function createLabSnapper(ids, metric = "lab") {
  const cache = new Map();
  const labs = metric === "lab" ? paletteLabs(ids) : null;
  return (r, g, b) => {
    const key = rgbKey(r, g, b);
    let v = cache.get(key);
    if (v === undefined) {
      v = labs ? nearestLab(srgbToLab(r, g, b), labs, ids) : nearestRgb(r, g, b, ids);
      cache.set(key, v);
    }
    return v;
  };
}

// Stateful Floyd–Steinberg quantiser (wplace-v1 core). Feed pixels in strict
// left→right, top→bottom order; it rotates its two error rows per line.
export function createWplaceQuantizer(ids, { metric = "lab", dither = true, width = 0 } = {}) {
  const labs = metric === "rgb" ? null : paletteLabs(ids);
  let errCurr = new Float32Array(Math.max(3, width * 3));
  let errNext = new Float32Array(Math.max(3, width * 3));
  let lastY = -1;

  function nearest(r, g, b) {
    if (metric === "compuphase") {
      let best = ids[0];
      let bd = Infinity;
      for (const id of ids) {
        const c = PALETTE_ALL[id];
        const d = compuphaseSquared(r, g, b, c[0], c[1], c[2]);
        if (d < bd) { bd = d; best = id; }
      }
      return best;
    }
    const lab = srgbToLab(r, g, b);
    if (metric === "ciede2000") {
      let best = ids[0];
      let bd = Infinity;
      for (let i = 0; i < labs.length; i++) {
        const d = ciede2000Squared(lab, labs[i]);
        if (d < bd) { bd = d; best = idFrom(i, ids); }
      }
      return best;
    }
    if (metric === "rgb") return nearestRgb(r, g, b, ids);
    // lab = CIE94-style distance
    let best = ids[0];
    let bd = Infinity;
    for (let i = 0; i < labs.length; i++) {
      const d = lab94Distance(lab, labs[i]);
      if (d < bd) { bd = d; best = ids[i]; }
    }
    return best;
  }
  const idFrom = (i, list) => list[i];

  return {
    // Returns the master palette index for one (already alpha-checked) pixel.
    snap(r, g, b, x, y) {
      if (y !== lastY) {
        if (lastY !== -1) {
          errCurr = errNext;
          errNext = new Float32Array(errCurr.length);
        }
        lastY = y;
      }
      const base = x * 3;
      const adjR = dither ? Math.min(255, Math.max(0, Math.round(r + (errCurr[base] ?? 0)))) : r;
      const adjG = dither ? Math.min(255, Math.max(0, Math.round(g + (errCurr[base + 1] ?? 0)))) : g;
      const adjB = dither ? Math.min(255, Math.max(0, Math.round(b + (errCurr[base + 2] ?? 0)))) : b;
      const idx = nearest(adjR, adjG, adjB);
      if (dither) {
        const c = PALETTE_ALL[idx];
        const er = adjR - c[0];
        const eg = adjG - c[1];
        const eb = adjB - c[2];
        const diffuse = (buf, bx, k) => {
          if (bx < 0 || bx >= buf.length) return;
          buf[bx] += er * k; buf[bx + 1] += eg * k; buf[bx + 2] += eb * k;
        };
        diffuse(errCurr, base + 3, 7 / 16);
        diffuse(errNext, base - 3, 3 / 16);
        diffuse(errNext, base, 5 / 16);
        diffuse(errNext, base + 3, 1 / 16);
        // The 7/16 already went into errCurr ahead; wplace diffuses into the
        // same row buffer it reads from, which is exactly this.
      }
      return idx;
    },
  };
}

// Back-compat wrapper used by the Node tests / earlier call sites.
export function createWplaceSnapper(ids, { dither = true, metric = "lab" } = {}) {
  const q = createWplaceQuantizer(ids, { metric, dither, width: 8192 });
  return (r, g, b, x = 0, y = 0) => q.snap(r, g, b, x, y);
}

// Candidate-set resolution for generator B, from the file's own settings.
// Stored file indices are bundle indices (1..63); master = bundle - 1.
export function resolveWplacePaletteIds(settings, deriveIds) {
  const all = PALETTE_ALL.map((_, i) => i);
  const mode = settings?.colorPaletteMode;
  if (mode === "free") return all.slice(0, 31); // bundle 1..31
  if (mode === "template") {
    const stored = settings?.tagColorIdxs ?? settings?.templateColorIdxs;
    if (Array.isArray(stored) && stored.length) {
      const ids = stored.filter((b) => Number.isInteger(b) && b >= 1 && b <= 63).map((b) => b - 1);
      if (ids.length) return [...new Set(ids)];
    }
    const derived = deriveIds?.();
    return derived?.length ? derived : all;
  }
  // "all", "unlocked" (account state unknowable here — best available is all),
  // and anything unrecognised.
  return all;
}

// --- browser driver ---------------------------------------------------------

const yieldToLoop = () =>
  new Promise((resolve) => { if (globalThis.scheduler?.yield) globalThis.scheduler.yield().then(resolve); else setTimeout(resolve, 0); });

function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

export async function snapTemplate({
  sourceImage, canvasWidth, canvasHeight, settings = {},
  algorithm = DEFAULT_SNAP_ALGORITHM, signal, onProgress,
}) {
  const useWplace = algorithm === SNAP_ALGORITHMS.WPLACE;
  const metric = typeof settings?.colorMetric === "string" ? settings.colorMetric : "lab";

  const srcW = sourceImage.naturalWidth || sourceImage.videoWidth || sourceImage.width;
  const srcH = sourceImage.naturalHeight || sourceImage.videoHeight || sourceImage.height;
  if (!srcW || !srcH) throw new Error("Template image has no size.");

  const strip = document.createElement("canvas");
  const ctx = strip.getContext("2d", { willReadFrequently: true });

  // Reads the native-resolution source strip covering dest rows [y0, y1).
  function readStrip(y0, y1) {
    const sy0 = Math.floor((y0 * srcH) / canvasHeight);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.ceil((y1 * srcH) / canvasHeight)));
    strip.width = srcW;
    strip.height = sy1 - sy0;
    ctx.clearRect(0, 0, srcW, strip.height);
    ctx.drawImage(sourceImage, 0, sy0, srcW, strip.height, 0, 0, srcW, strip.height);
    return { data: ctx.getImageData(0, 0, srcW, strip.height).data, sy0 };
  }
  const sample = (stripData, sy0, x, y) => {
    const sx = Math.floor((x * srcW) / canvasWidth);
    const sy = Math.floor((y * srcH) / canvasHeight) - sy0;
    const p = (sy * srcW + sx) * 4;
    return [stripData[p], stripData[p + 1], stripData[p + 2], stripData[p + 3]];
  };

  let ids;
  if (useWplace) {
    ids = resolveWplacePaletteIds(settings, () => {
      // "template" mode with no stored indices: scan distinct source colours,
      // nearest-match each, collect winners in first-appearance order.
      const labs = metric === "rgb" || metric === "compuphase" ? null : paletteLabs(PALETTE_ALL.map((_, i) => i));
      const cache = new Map();
      const found = [];
      const seen = new Set();
      const near = (r, g, b) => {
        const key = rgbKey(r, g, b);
        let v = cache.get(key);
        if (v === undefined) {
          if (metric === "compuphase") {
            let bd = Infinity; let best = 0;
            PALETTE_ALL.forEach((c, i) => { const d = compuphaseSquared(r, g, b, c[0], c[1], c[2]); if (d < bd) { bd = d; best = i; } });
            v = best;
          } else if (labs) {
            const lab = srgbToLab(r, g, b);
            v = metric === "ciede2000" ? PALETTE_ALL.map((_, i) => i).reduce((acc, id) => (ciede2000Squared(lab, labs[id]) < acc.d ? { id, d: ciede2000Squared(lab, labs[id]) } : acc), { id: 0, d: Infinity }).id
              : (() => { let bd = Infinity; let best = 0; labs.forEach((pl, i) => { const d = lab94Distance(lab, pl); if (d < bd) { bd = d; best = i; } }); return best; })();
          } else v = nearestRgb(r, g, b, PALETTE_ALL.map((_, i) => i));
          cache.set(key, v);
        }
        return v;
      };
      for (let y0 = 0; y0 < canvasHeight; y0 += STRIP_ROWS) {
        const { data, sy0 } = readStrip(y0, Math.min(canvasHeight, y0 + STRIP_ROWS));
        for (let y = y0; y < Math.min(canvasHeight, y0 + STRIP_ROWS); y++) {
          for (let x = 0; x < canvasWidth; x++) {
            const [r, g, b, a] = sample(data, sy0, x, y);
            if (a < 16) continue;
            const id = near(r, g, b);
            if (!seen.has(id)) { seen.add(id); found.push(id); }
          }
        }
      }
      return found;
    });
  } else {
    ids = PALETTE_ALL.map((_, i) => i);
  }

  const posOf = new Map(ids.map((id, i) => [id, i]));
  const snapLab = useWplace ? null : createLabSnapper(ids, metric === "lab" ? "lab" : "rgb");
  const quantizer = useWplace
    ? createWplaceQuantizer(ids, { metric, dither: settings?.dithering !== false, width: canvasWidth })
    : null;

  const indices = new Uint8Array(canvasWidth * canvasHeight);
  const needed = new Uint32Array(ids.length);

  for (let y0 = 0; y0 < canvasHeight; y0 += STRIP_ROWS) {
    throwIfAborted(signal);
    const y1 = Math.min(canvasHeight, y0 + STRIP_ROWS);
    const { data, sy0 } = readStrip(y0, y1);
    let at = y0 * canvasWidth;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < canvasWidth; x++, at++) {
        const [r, g, b, a] = sample(data, sy0, x, y);
        if (a < 16) { indices[at] = TRANSPARENT_INDEX; continue; }
        const idx = quantizer ? quantizer.snap(r, g, b, x, y) : snapLab(r, g, b);
        indices[at] = idx;
        needed[posOf.get(idx)]++;
      }
    }
    onProgress?.(y1, canvasHeight);
    if (y1 < canvasHeight) await yieldToLoop();
  }

  return { indices, palette: ids, needed, algorithm, paletteVersion: PALETTE_VERSION };
}

// Decodes a .wplace image dataUrl into an Image (Safari-safe path).
export function decodeTemplateImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode the template image."));
    img.src = dataUrl;
  });
}

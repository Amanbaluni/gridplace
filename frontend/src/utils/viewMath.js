// Maths for the pan / zoom view. The view is { z, tx, ty }: the board is scaled by z and then moved
// by (tx, ty) screen pixels, so a board point (bx, by) shows up at (bx * z + tx, by * z + ty).
// W and H are the size of the window onto the board, in pixels.

import { clamp } from "./geometry.js";
export { clamp };

export const MAX_ZOOM = 100;
// Frozen: it is handed out by `clampView` and used as the live view's starting value, so an in-place
// write anywhere would silently move every later "whole board" view.
export const WHOLE_BOARD = Object.freeze({ z: 1, tx: 0, ty: 0 });

// The whole board is always visible at zoom 1. When zoomed in, the board may be moved until half a
// window of empty space shows past its edge, which is what lets a small art next to the edge still
// be centred on screen.
export function clampView(v, W, H) {
  const z = clamp(v.z, 1, MAX_ZOOM);
  if (z <= 1.0005) return WHOLE_BOARD;
  const mx = W / 2, my = H / 2;
  return {
    z,
    tx: clamp(v.tx, W * (1 - z) - mx, mx),
    ty: clamp(v.ty, H * (1 - z) - my, my),
  };
}

// Zoom to `z`, keeping the board point under the screen point (px, py) where it is.
export function zoomAt(v, px, py, z, W, H) {
  const nz = clamp(z, 1, MAX_ZOOM);
  const k = nz / v.z;
  return clampView({ z: nz, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k }, W, H);
}

// The view that shows `rect` (board pixels) as large as possible with a little room around it.
// Not clamped on purpose: clampView allows exactly the margin this can need.
export function fitView(rect, W, H, pad = 0.03) {
  // A zero-size art or window has no meaningful fit (the division would be Infinity); the whole
  // board is the only safe view.
  if (!(rect?.w > 0) || !(rect?.h > 0) || !(W > 0) || !(H > 0)) return WHOLE_BOARD;
  const z = clamp(Math.min(W / rect.w, H / rect.h) * (1 - pad * 2), 1, MAX_ZOOM);
  return { z, tx: W / 2 - (rect.x + rect.w / 2) * z, ty: H / 2 - (rect.y + rect.h / 2) * z };
}

// The point of the board at the middle of the window.
const viewCentre = (v, W, H) => ({ x: (W / 2 - v.tx) / v.z, y: (H / 2 - v.ty) / v.z });

// A view part-way between a and b. The zoom is interpolated on a log scale and the board point
// at the middle of the window in a straight line, which makes a zoom feel even in speed.
export function mixViews(a, b, t, W, H) {
  const ca = viewCentre(a, W, H), cb = viewCentre(b, W, H);
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * t);
  const cx = ca.x + (cb.x - ca.x) * t, cy = ca.y + (cb.y - ca.y) * t;
  return { z, tx: W / 2 - cx * z, ty: H / 2 - cy * z };
}

// does a rectangle (board pixels) touch the part of the board on screen, plus `margin` screen pixels all round?
export function isNearScreen(r, v, W, H, margin) {
  const x0 = r.x * v.z + v.tx, y0 = r.y * v.z + v.ty;
  return x0 < W + margin && y0 < H + margin && x0 + r.w * v.z > -margin && y0 + r.h * v.z > -margin;
}

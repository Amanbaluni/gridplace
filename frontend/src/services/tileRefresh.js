// When each art asks for fresh tiles. Pure numbers, so the schedule can be tested in Node.
//
// Arts are spread over a handful of refresh slots instead of all refreshing on the same tick: with
// 30+ arts, one synchronised wave meant dozens of image requests and a repaint spike every interval.
// Six slots keep most of the tile sharing (arts on the same tile often fall in the same slot) while
// smoothing the rest.

export const REFRESH_MS = 60 * 1000;
export const CHECK_MS = 5 * 1000;
export const SLOTS = 6;

// A stable slot per art id. The offset shifts that art's 60 s boundary, so only about a sixth of the
// board refreshes at any one moment.
export function slotFor(id) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0) % SLOTS;
}

export const versionFor = (id, now = Date.now()) =>
  Math.floor((now - (slotFor(id) * REFRESH_MS) / SLOTS) / REFRESH_MS);

// Pure pieces of the change tracker: which arts are tracked, and how much memory that is allowed to
// cost. The canvas comparison itself is exercised in e2e/tracker.spec.js, where a real browser can
// draw and blend.
//
//   node tests/tracker.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import { CHANGE_TINT_FALLBACK, createPendingFrames, pickTracked, trackingBudget } from "../src/utils/changeTracker.js";

let pass = 0;
const ok = (condition, label) => { assert.ok(condition, label); pass++; };
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); pass++; };

// With an explicit budget the rule is Compare's steady canvases (8 bytes/px) against it, smallest
// first and with no per-art cap any more: the 9M-px art is not "too large", it simply sorts last.
const area = 1000 * 500;
const arts = [
  { _id: "big", width: 3000, height: 3000 },   // 9M px: formerly over a per-art cap, now just expensive
  { _id: "a", width: 1000, height: 500 },
  { _id: "b", width: 1000, height: 500 },
  { _id: "c", width: 1000, height: 500 },
];
const perArtBytes = area * 8;                  // previous picture + overlay, 4 bytes each
const picked = pickTracked(arts, { budgetBytes: perArtBytes * 2 });

eq([...picked.ids].sort(), ["a", "b"], "smallest arts first, the budget stops the rest");
eq(picked.tooLarge, [], "no art is too large any more: the per-art cap is gone");
eq(picked.overBudget, ["c", "big"], "arts that did not fit the budget are reported (the big one last, being largest)");
eq(picked.usedBytes, perArtBytes * 2, "the bytes used are the two Compare canvases of both tracked arts");
ok(picked.usedBytes <= picked.budgetBytes, "the budget is never exceeded");

// A full-size art (2048 x 2048, 4.19M px) is tracked now, and an empty board tracks nothing.
const atCap = pickTracked([{ _id: "cap", width: 2048, height: 2048 }], { budgetBytes: 1e9 });
eq([...atCap.ids], ["cap"], "a 2048x2048 art is tracked: there is no per-art pixel cap");
const none = pickTracked([], { budgetBytes: perArtBytes });
eq(none.ids.size, 0, "no arts, nothing tracked");
eq(none.usedBytes, 0, "and no bytes used");

// Without an explicit budget the whole-app memory model decides. On Node the detected class is
// whatever this machine reports, so pin the class: four 3.8M-px arts fit a 4 GB PC's 320 MB limit
// entirely (72 fixed + ~174 arts + ~44 workspace), where the old 96 MB budget stopped at three.
const pcBase = { formFactor: "pc", tier: "base" };
const fitAll = pickTracked(
  Array.from({ length: 4 }, (_, i) => ({ _id: `f${i}`, width: 2000, height: 1900 })),
  { deviceClass: pcBase },
);
eq(fitAll.ids.size, 4, "a within-limit board tracks every art, however large");
eq(fitAll.overBudget, [], "and leaves nothing out");
eq(fitAll.budgetBytes, 320 * 1024 * 1024, "the default budget reported is the device limit");

// An over-limit legacy board keeps the smallest arts that still fit the limit as a whole:
// fixed reserves + display canvases for ALL arts + Compare canvases for the tracked ones + the
// largest tracked art's workspace. 10 x 4M px on the 512 MB tier: 7 fit, 3 are left out.
const legacy = Array.from({ length: 10 }, (_, i) => ({ _id: `l${i}`, width: 2000, height: 2000 }));
const legacyPick = pickTracked(legacy, { deviceClass: { formFactor: "pc", tier: "upper" } });
eq(legacyPick.ids.size, 7, "an over-limit legacy board tracks what fits, smallest first");
eq(legacyPick.overBudget, ["l7", "l8", "l9"], "the rest are reported over budget, in smallest-first order");
eq(legacyPick.usedBytes, 7 * 4_000_000 * 8, "used bytes are the Compare canvases of the tracked arts");

// trackingBudget() is the Compare share of the device limit: limit minus fixed reserves, display
// canvases and the one workspace. With no arts the workspace assumes the largest allowed art.
const deskBudget = trackingBudget(undefined, pcBase);
ok(Number.isFinite(deskBudget.budgetBytes) && deskBudget.budgetBytes > 0, "a board gets a real byte budget");
eq(deskBudget.transientBytes, 2048 * 2048 * 12, "the default transient is one workspace for the largest allowed art");
eq(deskBudget.budgetBytes, 320 * 1024 * 1024 - 72 * 1024 * 1024 - 2048 * 2048 * 12, "the budget is the limit minus fixed reserves and that workspace");
eq(deskBudget.limitBytes, 320 * 1024 * 1024, "the device limit travels with the budget");
eq(trackingBudget([{ _id: "x", width: 2000, height: 1000 }], pcBase).transientBytes, 2_000_000 * 12, "with arts known, the transient is sized by the largest of them");
ok(/^rgb\(46, 216, 255\)$/.test(CHANGE_TINT_FALLBACK), "the tint fallback is cyan");

// A smaller device class gets a smaller Compare share of its (smaller) limit.
ok(
  trackingBudget(undefined, { formFactor: "phone", tier: "base" }).budgetBytes
    < trackingBudget(undefined, { formFactor: "pc", tier: "upper" }).budgetBytes,
  "a 4 GB phone gets a smaller tracking budget than an 8 GB PC",
);

// One pending comparison per tracker: a new frame replaces the one that is still waiting, and the
// replaced picture is released before the caller allocates the next one.
const released = [];
const slot = createPendingFrames({ release: (canvas) => released.push(canvas) });
eq(slot.count, 0, "nothing waits at first");
slot.push("first", { loaded: [], missing: [] });
eq(slot.count, 1, "a frame waits for its comparison");
slot.drop();
eq(released, ["first"], "the superseded frame is released");
eq(slot.count, 0, "and no longer waits");
slot.push("second", { loaded: [], missing: [] });
slot.push("third", { loaded: [], missing: [] });
eq(slot.count, 1, "only the newest frame waits");
eq(slot.take(), { frame: "third", loaded: [], missing: [] }, "taking the frame hands out the newest one");
eq(slot.count, 0, "and empties the slot");

console.log(`${pass} tracker checks passed`);

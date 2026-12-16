// Pure pieces of the change tracker: which arts are tracked, and how much memory that is allowed to
// cost. The canvas comparison itself is exercised in e2e/tracker.spec.js, where a real browser can
// draw and blend.
//
//   node tests/tracker.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import { CHANGE_TINT_FALLBACK, createPendingFrames, pickTracked, resolveTint, trackingBudget } from "../src/utils/changeTracker.js";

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
// whatever this machine reports, so pin the class. Honest pricing (H-04 + R-05): PC fixed reserves
// are 120 MB (24 shell + 96 tile cache), display for all four arts ~58 MB, then Compare canvases
// and one workspace on top — three of the four 3.8M-px arts fit a 4 GB PC's 320 MB limit entirely,
// the fourth is left out (where the old all-in pricing tracked all four against a 72 MB reserve).
const pcBase = { formFactor: "pc", tier: "base" };
const fitAll = pickTracked(
  Array.from({ length: 4 }, (_, i) => ({ _id: `f${i}`, width: 2000, height: 1900 })),
  { deviceClass: pcBase },
);
eq(fitAll.ids.size, 3, "the smallest three fit the whole limit exactly accounted; the fourth is left out");
eq(fitAll.overBudget, ["f3"], "and the largest (id-last on the tie) art is reported over budget");
eq(fitAll.budgetBytes, 320 * 1024 * 1024, "the default budget reported is the device limit");

// A large board keeps the smallest arts that still fit the limit as a whole:
// fixed reserves + display canvases for ALL arts + Compare canvases for the tracked ones + the
// largest tracked art's workspace. 10 x 4M px on the 512 MB tier: 6 fit, 4 are left out (was 7
// under the old 72 MB fixed reserve; the PC tile reserve is now 96 MB, R-05).
const legacy = Array.from({ length: 10 }, (_, i) => ({ _id: `l${i}`, width: 2000, height: 2000 }));
const legacyPick = pickTracked(legacy, { deviceClass: { formFactor: "pc", tier: "upper" } });
eq(legacyPick.ids.size, 6, "a large board tracks what fits, smallest first");
eq(legacyPick.overBudget, ["l6", "l7", "l8", "l9"], "the rest are reported over budget, in smallest-first order");
eq(legacyPick.usedBytes, 6 * 4_000_000 * 8, "used bytes are the Compare canvases of the tracked arts");

// trackingBudget() is the Compare share of the device limit: limit minus fixed reserves, display
// canvases and the one workspace. With no arts the workspace assumes the largest allowed art.
const deskBudget = trackingBudget(undefined, pcBase);
ok(Number.isFinite(deskBudget.budgetBytes) && deskBudget.budgetBytes > 0, "a board gets a real byte budget");
eq(deskBudget.transientBytes, 2048 * 2048 * 12, "the default transient is one workspace for the largest allowed art");
eq(deskBudget.budgetBytes, 320 * 1024 * 1024 - 120 * 1024 * 1024 - 2048 * 2048 * 12, "the budget is the limit minus PC fixed reserves (24 + 96) and that workspace");
eq(deskBudget.limitBytes, 320 * 1024 * 1024, "the device limit travels with the budget");
eq(trackingBudget([{ _id: "x", width: 2000, height: 1000 }], pcBase).transientBytes, 2_000_000 * 12, "with arts known, the transient is sized by the largest of them");
ok(/^rgb\(184, 15, 102\)$/.test(CHANGE_TINT_FALLBACK), "the tint fallback is the atelier-light --changed (#b80f66)");
// The tint is resolved from the theme store per draw: every theme/mode answers its own --changed hex
// (parity with themes.css is themes.mjs + security.mjs), auto follows the supplied system value, and
// an unknown theme/mode falls back to atelier resolved the same way rather than throwing.
eq(resolveTint({ theme: "atelier", mode: "auto" }, false), "#b80f66", "atelier auto on a light device is the light plum");
eq(resolveTint({ theme: "atelier", mode: "auto" }, true), "#e84393", "atelier auto on a dark device is the dark pink");
eq(resolveTint({ theme: "drafting", mode: "light" }, true), "#6f9e00", "an explicit light setting ignores the device");
eq(resolveTint({ theme: "drafting", mode: "dark" }, false), "#b7f02a", "an explicit dark setting ignores the device");
eq(resolveTint({ theme: "pixel", mode: "auto" }, false), "#ff2e88", "pixel light is its coral pink");
eq(resolveTint({ theme: "pixel", mode: "auto" }, true), "#ff2e88", "pixel dark keeps the same pink");
eq(resolveTint({ theme: "swiss", mode: "light" }, false), "#1e40ff", "swiss light is ultramarine");
eq(resolveTint({ theme: "swiss", mode: "auto" }, true), "#5b7cff", "swiss auto on a dark device is the lighter blue");
eq(resolveTint({ theme: "nope", mode: "nope" }, true), "#e84393", "an unknown pref falls back to atelier, still resolving auto");
eq(resolveTint(), "#b80f66", "with no argument on Node (no device scheme) the tint is the atelier-light fallback");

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
eq(released, ["first", "second"], "pushing over a waiting frame releases the overwritten one (no leaked canvas)");

console.log(`${pass} tracker checks passed`);

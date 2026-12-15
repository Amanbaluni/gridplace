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

// Four arts: one over the per-art cap and three that share a budget with room for two.
const area = 1000 * 500;
const arts = [
  { _id: "big", width: 3000, height: 3000 },   // 9M px, over the 4M cap
  { _id: "a", width: 1000, height: 500 },
  { _id: "b", width: 1000, height: 500 },
  { _id: "c", width: 1000, height: 500 },
];
const perArtBytes = area * 2 * 4;              // previous picture + overlay, 4 bytes each
const picked = pickTracked(arts, { budgetBytes: perArtBytes * 2 });

eq([...picked.ids].sort(), ["a", "b"], "smallest arts first, the budget stops the rest");
eq(picked.tooLarge, ["big"], "an art over the per-art cap is reported as too large");
eq(picked.overBudget, ["c"], "an art that did not fit the budget is reported separately");
eq(picked.usedBytes, perArtBytes * 2, "the bytes used are the two canvases of both tracked arts");
ok(picked.usedBytes <= picked.budgetBytes, "the budget is never exceeded");

// The per-art cap itself is allowed, and an empty board tracks nothing.
const atCap = pickTracked([{ _id: "cap", width: 2000, height: 2000 }], { budgetBytes: 1e9 });
eq([...atCap.ids], ["cap"], "an art exactly at the per-art cap is tracked");
const none = pickTracked([], { budgetBytes: perArtBytes });
eq(none.ids.size, 0, "no arts, nothing tracked");
eq(none.usedBytes, 0, "and no bytes used");

// The default budget is a positive number and smaller on a small device; the tint is cyan.
const deskBudget = trackingBudget();
ok(Number.isFinite(deskBudget.budgetBytes) && deskBudget.budgetBytes > 0, "a board gets a real byte budget");
ok(deskBudget.budgetBytes >= 16 * 1024 * 1024, "even a small device keeps a useful budget");
ok(/^rgb\(46, 216, 255\)$/.test(CHANGE_TINT_FALLBACK), "the tint fallback is cyan");

// The budget is an upper bound the board must respect, and the transient canvases of a comparison
// are accounted for next to it rather than inside it.
ok(deskBudget.budgetBytes <= 96 * 1024 * 1024, "the steady budget never exceeds the desktop cap");
eq(deskBudget.transientBytes, 4_000_000 * 3 * 4, "one comparison adds three canvases, at the per-art cap");
ok(deskBudget.budgetBytes + deskBudget.transientBytes <= 144 * 1024 * 1024, "budget plus transient stays bounded");

// A board with a lot of art stays under the budget on a device that reports little memory.
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
Object.defineProperty(globalThis, "navigator", { value: { deviceMemory: 2, hardwareConcurrency: 4 }, configurable: true });
const smallBudget = trackingBudget();
if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
else delete globalThis.navigator;
ok(smallBudget.budgetBytes < trackingBudget().budgetBytes, "a 2 GB device gets a smaller tracking budget than a desktop");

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

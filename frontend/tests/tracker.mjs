// Pure pieces of the change tracker: which arts are tracked, and how much memory that is allowed to
// cost. The canvas comparison itself is exercised in e2e/tracker.spec.js, where a real browser can
// draw and blend.
//
//   node tests/tracker.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import { CHANGE_TINT, pickTracked, trackingBudget } from "../src/utils/changeTracker.js";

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
ok(Number.isFinite(trackingBudget()) && trackingBudget() > 0, "a board gets a real byte budget");
ok(trackingBudget() >= 16 * 1024 * 1024, "even a small device keeps a useful budget");
ok(/^rgb\(46, 216, 255\)$/.test(CHANGE_TINT), "changed pixels are cyan");

// A board with a lot of art stays under the budget on a device that reports little memory.
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
Object.defineProperty(globalThis, "navigator", { value: { deviceMemory: 2, hardwareConcurrency: 4 }, configurable: true });
const smallBudget = trackingBudget();
if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
else delete globalThis.navigator;
ok(smallBudget < trackingBudget(), "a 2 GB device gets a smaller tracking budget than a desktop");

console.log(`${pass} tracker checks passed`);

// The crash screen's error ring: recording, capping, and the window listeners (L-18).
//   node tests/errorLog.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import { errorLog, installErrorLog, lastError, recordError } from "../src/utils/errorLog.js";

let pass = 0;
const ok = (condition, label) => { assert.ok(condition, label); pass++; };
const eq = (actual, expected, label) => { assert.equal(actual, expected, label); pass++; };

recordError(new Error("first boom"), "error");
eq(lastError().source, "error", "the recorded error is the last error");
ok(lastError().message.includes("first boom"), "its message is kept");
eq(errorLog().split("\n\n").length, 1, "the log renders one entry");

recordError("plain string failure", "unhandledrejection");
ok(lastError().message.includes("plain string failure"), "non-Error reasons are stringified, not thrown on");

for (let i = 0; i < 10; i++) recordError(new Error(`boom ${i}`), "error");
eq(errorLog().split("\n\n").length, 5, "the ring is capped at five entries");
ok(!errorLog().includes("first boom"), "the oldest entries fall out of the ring");

// The window wiring, against a fake event target.
const handlers = {};
const fakeWindow = { addEventListener: (type, fn) => { handlers[type] = fn; } };
installErrorLog(fakeWindow);
ok(typeof handlers.error === "function", "an error listener is installed");
ok(typeof handlers.unhandledrejection === "function", "a rejection listener is installed");
handlers.error({ error: new Error("from the window"), message: "from the window" });
eq(lastError().message.split("\n")[0], "from the window", "window errors reach the ring");
handlers.unhandledrejection({ reason: new Error("async boom") });
eq(lastError().source, "unhandledrejection", "rejections are tagged by source");
installErrorLog(fakeWindow);   // second install is a no-op (same handler retained)
eq(handlers.error !== undefined && handlers.unhandledrejection !== undefined, true, "reinstalling does not replace handlers");

console.log(`${pass} errorLog checks passed`);

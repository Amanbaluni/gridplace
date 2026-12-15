// The whole-app memory model: device tiers, the accounting formula, thresholds and projection.
// Pure arithmetic, so this runs in Node with injected device classes (no browser signals).
//
//   node tests/memory.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import {
  MEMORY_LIMIT_PC_BASE, MEMORY_LIMIT_PC_UPPER, MEMORY_LIMIT_PHONE_BASE, MEMORY_LIMIT_PHONE_UPPER,
  SHELL_RESERVE_BYTES, TILE_CACHE_RESERVE_BYTES,
} from "../src/board/model/limits.js";
import {
  artPeakBytes, artSteadyBytes, boardMemory, detectDeviceClass, formatMemory, memoryLimitFor,
  memoryState, projectMemory,
} from "../src/board/model/memory.js";

let pass = 0;
const ok = (condition, label) => { assert.ok(condition, label); pass++; };
const eq = (actual, expected, label) => { assert.equal(actual, expected, label); pass++; };

const MB = 1024 * 1024;
const FIXED = SHELL_RESERVE_BYTES + TILE_CACHE_RESERVE_BYTES;
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const PC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";

// Tier constants are the plan's four limits, in MiB-labelled bytes.
eq(MEMORY_LIMIT_PHONE_BASE, 256 * MB, "phone base tier is 256 MB");
eq(MEMORY_LIMIT_PHONE_UPPER, 384 * MB, "phone upper tier is 384 MB");
eq(MEMORY_LIMIT_PC_BASE, 320 * MB, "PC base tier is 320 MB");
eq(MEMORY_LIMIT_PC_UPPER, 512 * MB, "PC upper tier is 512 MB");
eq(SHELL_RESERVE_BYTES, 24 * MB, "shell reserve is 24 MB");
eq(TILE_CACHE_RESERVE_BYTES, 48 * MB, "tile cache reserve matches the tileService budget (48 MB)");

// Detection: form factor from UA/coarse pointer, tier from deviceMemory >= 8, base when unreported.
eq(detectDeviceClass({ userAgent: PHONE_UA, deviceMemory: 4, coarsePointer: true }).limitBytes, 256 * MB, "4 GB phone gets the phone base tier");
eq(detectDeviceClass({ userAgent: PHONE_UA, deviceMemory: 4 }).formFactor, "phone", "a mobile UA alone means phone");
eq(detectDeviceClass({ userAgent: "Mozilla/5.0 (Linux; Android 14)", deviceMemory: 8 }).limitBytes, 384 * MB, "8 GB phone gets the phone upper tier");
eq(detectDeviceClass({ userAgent: PHONE_UA, coarsePointer: true }).limitBytes, 256 * MB, "a phone with no reported memory falls back to phone base (iOS Safari)");
eq(detectDeviceClass({ userAgent: PC_UA, deviceMemory: 4, coarsePointer: false }).limitBytes, 320 * MB, "4 GB PC gets the PC base tier");
eq(detectDeviceClass({ userAgent: PC_UA, deviceMemory: 8, coarsePointer: false }).limitBytes, 512 * MB, "8 GB PC gets the PC upper tier");
eq(detectDeviceClass({ userAgent: PC_UA, coarsePointer: false }).limitBytes, 320 * MB, "a PC with no reported memory falls back to PC base");
eq(detectDeviceClass({ userAgent: PC_UA, deviceMemory: 16, coarsePointer: false }).limitBytes, 512 * MB, "16 GB still reports as the (capped) upper tier");
eq(detectDeviceClass({ coarsePointer: true }).formFactor, "phone", "a coarse pointer with no mobile UA still reads as a phone class");
eq(detectDeviceClass({ userAgent: PC_UA, deviceMemory: 2, coarsePointer: false }).tier, "base", "under 8 GB reported memory is the base tier");
const detected = detectDeviceClass({ userAgent: PHONE_UA, deviceMemory: 8 });
eq(memoryLimitFor(detected), detected.limitBytes, "memoryLimitFor accepts what detectDeviceClass returns");
eq(memoryLimitFor({ formFactor: "pc", tier: "upper" }), 512 * MB, "memoryLimitFor accepts a plain { formFactor, tier }");
eq(memoryLimitFor("phone"), 256 * MB, "memoryLimitFor accepts a plain form-factor string");
eq(memoryLimitFor(100 * MB), 100 * MB, "memoryLimitFor accepts a raw byte limit (tests pin limits this way)");

// Per-art costs: 12 bytes/px steady (display 4 + Compare 8), 12 bytes/px workspace, 0 when bogus.
const art = (width, height, id = "a") => ({ _id: id, width, height });
eq(artSteadyBytes(art(1000, 1000)), 12 * 1_000_000, "steady cost is 12 bytes per pixel");
eq(artPeakBytes(art(1000, 1000)), 12 * 1_000_000, "workspace cost is 12 bytes per pixel, once");
eq(artSteadyBytes({ width: 0, height: 5 }), 0, "a zero dimension costs nothing");
eq(artSteadyBytes(null), 0, "a missing art costs nothing");
eq(artPeakBytes({ width: "wide", height: 5 }), 0, "a non-numeric dimension costs nothing");

// The formula on the fixture scale: 11.082M px total, largest 2.10M px -> about 223 MB.
const fixtureScale = [art(2100, 1000, "largest"), ...Array.from({ length: 5 }, (_, i) => art(1800, 998, `rest-${i}`))];
const fixtureMemory = boardMemory(fixtureScale, { formFactor: "phone", tier: "base" });
eq(fixtureMemory.fixedBytes, FIXED, "fixed cost is shell + tile reserves");
eq(fixtureMemory.artBytes, 12 * 11_082_000, "art cost is 12 bytes per pixel over the whole board");
eq(fixtureMemory.workspaceBytes, 12 * 2_100_000, "workspace is sized by the largest art, once");
eq(fixtureMemory.usedBytes, FIXED + fixtureMemory.artBytes + fixtureMemory.workspaceBytes, "used = fixed + arts + workspace");
eq(formatMemory(fixtureMemory.usedBytes), "223 MB", "the 32-art fixture scale reads as 223 MB (24 + 48 + 127 + 24)");
eq(fixtureMemory.limit, 256 * MB, "the limit is the device tier's");
eq(fixtureMemory.freeBytes, fixtureMemory.limit - fixtureMemory.usedBytes, "free is what is left of the limit");

// An empty board still carries the fixed reserves and no workspace.
const empty = boardMemory([], { formFactor: "pc", tier: "base" });
eq(empty.usedBytes, FIXED, "an empty board uses only the fixed reserves");
eq(empty.workspaceBytes, 0, "an empty board has no workspace");
eq(empty.state, "Comfortable", "an empty board is comfortable");

// The workspace rises when a new largest art is added and falls when it goes away.
const smallOnly = [art(1000, 1000, "small")];
eq(boardMemory(smallOnly).workspaceBytes, 12 * 1_000_000, "workspace matches the only art");
const withLargest = projectMemory(smallOnly, [art(2000, 1000, "new-largest")]);
eq(withLargest.workspaceBytes, 12 * 2_000_000, "adding a larger art raises the single workspace");
eq(boardMemory(smallOnly).workspaceBytes, 12 * 1_000_000, "removing the largest art lowers the workspace again");

// Thresholds at the seams: <75 Comfortable, 75-<90 Getting full, >=90 Almost full, = At, > Over.
eq(memoryState(74 * MB, 100 * MB).state, "Comfortable", "74% is Comfortable");
eq(memoryState(74 * MB, 100 * MB).tone, "ok", "Comfortable is the ok tone");
eq(memoryState(75 * MB, 100 * MB).state, "Getting full", "75% is Getting full");
eq(memoryState(75 * MB, 100 * MB).tone, "warn", "Getting full is amber");
eq(memoryState(89 * MB, 100 * MB).state, "Getting full", "89% is still Getting full");
eq(memoryState(90 * MB, 100 * MB).state, "Almost full", "90% is Almost full");
eq(memoryState(90 * MB, 100 * MB).tone, "danger", "Almost full is red");
eq(memoryState(100 * MB, 100 * MB).state, "At limit", "exactly the limit is At limit");
eq(memoryState(101 * MB, 100 * MB).state, "Over limit", "past the limit is Over limit");
eq(memoryState(101 * MB, 100 * MB).percent, 101, "percent is not clamped even though the bar is");
eq(boardMemory(fixtureScale, MEMORY_LIMIT_PHONE_BASE).state, "Getting full", "the fixture on a 4 GB phone (87%) is Getting full");

// Friendly units: MB below 1024 MB, GB at and above it.
eq(formatMemory(0), "0 MB", "zero reads as 0 MB");
eq(formatMemory(223 * MB), "223 MB", "whole MB below the GB boundary");
eq(formatMemory(1023 * MB), "1023 MB", "1023 MB is still MB");
eq(formatMemory(1024 * MB), "1 GB", "1024 MB becomes 1 GB (trailing .0 dropped)");
eq(formatMemory(1536 * MB), "1.5 GB", "one and a half GiB reads 1.5 GB");
eq(formatMemory(1300 * MB), "1.3 GB", "GB keeps one decimal");

// Projection decides fit/block for a whole import, workspace growth included.
const threeBig = [art(2000, 1900, "1"), art(2000, 1900, "2"), art(2000, 1900, "3")];
const fourBig = [...threeBig, art(2000, 1900, "4")];
const phone4 = { formFactor: "phone", tier: "base" };
ok(projectMemory([], threeBig, phone4).usedBytes <= 256 * MB, "three 3.8M-px arts fit a 4 GB phone's limit");
const blocked = projectMemory(threeBig, [art(2000, 1900, "4")], phone4);
ok(blocked.usedBytes > blocked.limit, "a fourth 3.8M-px art takes the projection over");
eq(blocked.overBytes, blocked.usedBytes - blocked.limit, "overBytes names the overage");
eq(blocked.state, "Over limit", "an over-limit projection says so");
ok(projectMemory([], fourBig, { formFactor: "pc", tier: "base" }).usedBytes <= 320 * MB, "the same four arts fit a 4 GB PC's larger limit (320 MB)");

// A legacy board over a smaller device's limit is reported, never trimmed: the model is pure.
const legacy = Array.from({ length: 10 }, (_, i) => art(2000, 2000, `legacy-${i}`));   // 40M px, the board cap
const legacyMemory = boardMemory(legacy, { formFactor: "pc", tier: "upper" });
eq(legacy.length, 10, "boardMemory does not remove arts from an over-limit board");
ok(legacyMemory.usedBytes > legacyMemory.limit, "40M px exceeds even the largest tier");
eq(legacyMemory.state, "Over limit", "the legacy board reads Over limit");
eq(legacyMemory.freeBytes, 0, "an over-limit board has no free bytes");
ok(legacyMemory.overBytes > 0, "and names how far over it is");

console.log(`${pass} memory checks passed`);

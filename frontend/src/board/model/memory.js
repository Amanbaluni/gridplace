// The whole-app memory budget: pure arithmetic over arts and a device class, no DOM at import, so
// Node can test it. `boardMemory` prices the committed, always-resident cost (fixed reserves plus
// every art's display canvas, plus Compare's canvases for the tracked set when the caller supplies
// it — trackers now run always, so those canvases are always resident too). pickTracked
// (changeTracker.js) chooses the tracked subset so fixed + display + compare + workspace fits
// the limit by construction, which is why the import gate can stay display-priced: whenever the
// display cost fits, some tracked subset (possibly empty) fits alongside it.

import {
  ART_WORKSPACE_BYTES_PER_PIXEL,
  COMPARE_BYTES_PER_PIXEL,
  DISPLAY_BYTES_PER_PIXEL,
  MEMORY_LIMIT_PC_BASE,
  MEMORY_LIMIT_PC_UPPER,
  MEMORY_LIMIT_PHONE_BASE,
  MEMORY_LIMIT_PHONE_UPPER,
  SHELL_RESERVE_BYTES,
  TILE_CACHE_RESERVE_BYTES,
  TILE_CACHE_RESERVE_BYTES_PC,
} from "./limits.js";

const MB = 1024 * 1024;

export function artPixels(art) {
  const { width, height } = art ?? {};
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? width * height : 0;
}

// The always-resident cost of one art: its display canvas. (Compare's two canvases per tracked
// art are charged separately in boardMemory when the tracked set is supplied.)
export function artSteadyBytes(art) {
  return DISPLAY_BYTES_PER_PIXEL * artPixels(art);
}

// The one comparison workspace this art would need if it were the largest being compared.
export function artPeakBytes(art) {
  return ART_WORKSPACE_BYTES_PER_PIXEL * artPixels(art);
}

const PHONE_UA = /android|iphone|ipad|ipod|mobile|webos|blackberry|opera mini|iemobile/i;

// Reads the browser's signals by default; tests inject a plain env object instead.
// Phone vs PC: a mobile user agent, or a coarse (touch) primary pointer — the same coarse-pointer
// signal the change tracker has always used as its small-device hint. Tier: `deviceMemory >= 8`
// picks the upper tier, anything else (including unreported, as on iOS) the base tier.
export function detectDeviceClass(env) {
  const nav = typeof navigator !== "undefined" ? navigator : {};
  const source = env ?? {
    deviceMemory: nav.deviceMemory,
    userAgent: nav.userAgent ?? "",
    hardwareConcurrency: nav.hardwareConcurrency,
    maxTouchPoints: nav.maxTouchPoints,
    coarsePointer: typeof matchMedia === "function" ? matchMedia("(pointer: coarse)").matches : undefined,
  };
  const formFactor = PHONE_UA.test(source.userAgent ?? "") || source.coarsePointer === true ? "phone" : "pc";
  const tier = source.deviceMemory >= 8 ? "upper" : "base";
  return { formFactor, tier, limitBytes: memoryLimitFor({ formFactor, tier }) };
}

// Resolves any accepted device-class shape to { formFactor, tier }. A raw pinned limit carries no
// class: priced at the phone tier (the smaller fixed reserves), which keeps pinned-limit tests
// conservative for Compare headroom. Strings match whole tokens only ("upper" means upper; an
// "8" anywhere in the string does not).
function resolveClass(deviceClass) {
  if (typeof deviceClass === "string") {
    const name = deviceClass.toLowerCase();
    return { formFactor: name.includes("phone") ? "phone" : "pc", tier: name.includes("upper") ? "upper" : "base" };
  }
  if (deviceClass && (deviceClass.formFactor || deviceClass.tier)) {
    return {
      formFactor: deviceClass.formFactor === "phone" ? "phone" : "pc",
      tier: deviceClass.tier === "upper" ? "upper" : "base",
    };
  }
  if (deviceClass && Number.isFinite(deviceClass.limitBytes) && deviceClass.limitBytes > 0) {
    return { formFactor: "phone", tier: "base" };
  }
  return detectDeviceClass();
}

// The tile cache's share of the fixed reserves for a class: the same function tileService's
// default budget resolves through, so the accounting and the cache cannot drift apart (R-05).
export function tileCacheReserveBytes(deviceClass) {
  return resolveClass(deviceClass).formFactor === "pc" ? TILE_CACHE_RESERVE_BYTES_PC : TILE_CACHE_RESERVE_BYTES;
}

// Tile fetch concurrency by the same device class: the upper tier (deviceMemory >= 8)
// preloads at 8 in flight, base tier stays at 4. The retained cache budget above is
// unchanged — this only widens the transient in-flight window on well-resourced devices
// (the upstream serves HTTP/2 to browsers, so 4 strands parallel streams).
export function tileConcurrency(deviceClass) {
  return resolveClass(deviceClass).tier === "upper" ? 8 : 4;
}

export function fixedMemoryBytes(deviceClass) {
  return SHELL_RESERVE_BYTES + tileCacheReserveBytes(deviceClass);
}

// Accepts what detectDeviceClass returns, a plain { formFactor, tier } or limitBytes object, a
// "phone"/"pc" string, or a raw byte number — so callers and tests can pin a class without a browser.
export function memoryLimitFor(deviceClass) {
  if (typeof deviceClass === "number" && Number.isFinite(deviceClass) && deviceClass > 0) return deviceClass;
  if (deviceClass && Number.isFinite(deviceClass.limitBytes) && deviceClass.limitBytes > 0) return deviceClass.limitBytes;
  const cls = resolveClass(deviceClass);
  if (cls.formFactor === "phone") return cls.tier === "upper" ? MEMORY_LIMIT_PHONE_UPPER : MEMORY_LIMIT_PHONE_BASE;
  return cls.tier === "upper" ? MEMORY_LIMIT_PC_UPPER : MEMORY_LIMIT_PC_BASE;
}

// Thresholds on the raw ratio; `percent` is the rounded figure for display, or null when it
// cannot be computed (no positive limit) instead of a misleading 0/NaN. Non-finite or negative
// inputs clamp to zero used: a broken reading must never report "Over limit" or a calm NaN%.
export function memoryState(usedBytes, limitBytes) {
  const used = Number.isFinite(usedBytes) && usedBytes > 0 ? usedBytes : 0;
  const limit = Number.isFinite(limitBytes) && limitBytes > 0 ? limitBytes : 0;
  const percent = limit ? Math.round((100 * used) / limit) : null;
  let tone, state;
  if (used > limit && limit) { tone = "danger"; state = "Over limit"; }
  else if (limit && used === limit) { tone = "danger"; state = "At limit"; }
  else if (limit && used / limit >= 0.9) { tone = "danger"; state = "Almost full"; }
  else if (limit && used / limit >= 0.75) { tone = "warn"; state = "Getting full"; }
  else { tone = "ok"; state = "Comfortable"; }
  return { tone, state, percent };
}

// The committed cost of a board: fixed reserves plus every art's display canvas, plus — when
// `trackedIds` (array or Set of art ids) is supplied — Compare's steady canvases for exactly
// that set, since trackers now run always. The one comparison workspace is reported separately
// (`workspaceBytes`, the largest art's would-be workspace) and never counted here.
export function boardMemory(arts, deviceClass, trackedIds = null) {
  const list = arts ?? [];
  const limit = memoryLimitFor(deviceClass);
  const fixedBytes = fixedMemoryBytes(deviceClass);
  const tracked = trackedIds ? (trackedIds instanceof Set ? trackedIds : new Set(trackedIds)) : null;
  let artBytes = 0, workspaceBytes = 0, compareBytes = 0;
  for (const art of list) {
    artBytes += artSteadyBytes(art);
    workspaceBytes = Math.max(workspaceBytes, artPeakBytes(art));
    if (tracked?.has(art._id)) compareBytes += COMPARE_BYTES_PER_PIXEL * artPixels(art);
  }
  const usedBytes = fixedBytes + artBytes + compareBytes;
  const { tone, state, percent } = memoryState(usedBytes, limit);
  return {
    limit, limitBytes: limit, fixedBytes, artBytes, compareBytes, workspaceBytes, usedBytes,
    freeBytes: Math.max(0, limit - usedBytes), overBytes: Math.max(0, usedBytes - limit),
    tone, state, percent,
  };
}

// What the board would cost after adding, on the same committed pricing. An import is blocked
// only when the always-resident cost itself exceeds the tier; Compare's canvases adapt (the
// tracked subset shrinks to fit), so callers may omit `trackedIds` for the gate and pass the
// projected set (pickTracked over the projected board) for an honest meter.
export function projectMemory(currentArts, additions, deviceClass, trackedIds = null) {
  return boardMemory([...(currentArts ?? []), ...(additions ?? [])], deviceClass, trackedIds);
}

// MB (MiB) below 1024 MB, GB at 1024 MB and above with one decimal, trailing ".0" dropped.
export function formatMemory(bytes) {
  if (!Number.isFinite(bytes)) return bytes > 0 ? ">999 GB" : "0 MB";
  if (bytes <= 0) return "0 MB";
  const mb = bytes / MB;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const text = (mb / 1024).toFixed(1);
  return `${text.endsWith(".0") ? text.slice(0, -2) : text} GB`;
}

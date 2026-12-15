// The whole-app memory budget: pure arithmetic over arts and a device class, no DOM at import, so
// Node can test it. Usage is the committed worst case for full functionality (board picture plus
// Compare for every art), not a live reading — it must not jump while tiles load.

import {
  ART_STEADY_BYTES_PER_PIXEL,
  ART_WORKSPACE_BYTES_PER_PIXEL,
  MEMORY_LIMIT_PC_BASE,
  MEMORY_LIMIT_PC_UPPER,
  MEMORY_LIMIT_PHONE_BASE,
  MEMORY_LIMIT_PHONE_UPPER,
  SHELL_RESERVE_BYTES,
  TILE_CACHE_RESERVE_BYTES,
} from "./limits.js";

const MB = 1024 * 1024;
export const FIXED_MEMORY_BYTES = SHELL_RESERVE_BYTES + TILE_CACHE_RESERVE_BYTES;

export function artPixels(art) {
  const { width, height } = art ?? {};
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? width * height : 0;
}

export function artSteadyBytes(art) {
  return ART_STEADY_BYTES_PER_PIXEL * artPixels(art);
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

// Accepts what detectDeviceClass returns, a plain { formFactor, tier } or limitBytes object, a
// "phone"/"pc" string, or a raw byte number — so callers and tests can pin a class without a browser.
export function memoryLimitFor(deviceClass) {
  if (typeof deviceClass === "number" && Number.isFinite(deviceClass) && deviceClass > 0) return deviceClass;
  if (typeof deviceClass === "string") {
    const name = deviceClass.toLowerCase();
    return name.includes("phone")
      ? (name.includes("upper") || name.includes("8") ? MEMORY_LIMIT_PHONE_UPPER : MEMORY_LIMIT_PHONE_BASE)
      : (name.includes("upper") || name.includes("8") ? MEMORY_LIMIT_PC_UPPER : MEMORY_LIMIT_PC_BASE);
  }
  if (deviceClass && Number.isFinite(deviceClass.limitBytes) && deviceClass.limitBytes > 0) return deviceClass.limitBytes;
  const cls = deviceClass ?? detectDeviceClass();
  if (cls.formFactor === "phone") return cls.tier === "upper" ? MEMORY_LIMIT_PHONE_UPPER : MEMORY_LIMIT_PHONE_BASE;
  return cls.tier === "upper" ? MEMORY_LIMIT_PC_UPPER : MEMORY_LIMIT_PC_BASE;
}

// Thresholds on the raw ratio; `percent` is the rounded figure for display.
export function memoryState(usedBytes, limitBytes) {
  const limit = limitBytes > 0 ? limitBytes : 0;
  const percent = limit ? Math.round((100 * usedBytes) / limit) : 0;
  let tone, state;
  if (usedBytes > limit) { tone = "danger"; state = "Over limit"; }
  else if (usedBytes === limit) { tone = "danger"; state = "At limit"; }
  else if (limit && usedBytes / limit >= 0.9) { tone = "danger"; state = "Almost full"; }
  else if (limit && usedBytes / limit >= 0.75) { tone = "warn"; state = "Getting full"; }
  else { tone = "ok"; state = "Comfortable"; }
  return { tone, state, percent };
}

export function boardMemory(arts, deviceClass) {
  const list = arts ?? [];
  const limit = memoryLimitFor(deviceClass);
  const fixedBytes = FIXED_MEMORY_BYTES;
  let artBytes = 0, workspaceBytes = 0;
  for (const art of list) {
    artBytes += artSteadyBytes(art);
    workspaceBytes = Math.max(workspaceBytes, artPeakBytes(art));
  }
  const usedBytes = fixedBytes + artBytes + workspaceBytes;
  const { tone, state, percent } = memoryState(usedBytes, limit);
  return {
    limit, limitBytes: limit, fixedBytes, artBytes, workspaceBytes, usedBytes,
    freeBytes: Math.max(0, limit - usedBytes), overBytes: Math.max(0, usedBytes - limit),
    tone, state, percent,
  };
}

// What the board would cost after adding: the combined list decides the workspace, so an addition
// larger than every current art also raises the single workspace.
export function projectMemory(currentArts, additions, deviceClass) {
  return boardMemory([...(currentArts ?? []), ...(additions ?? [])], deviceClass);
}

// MB (MiB) below 1024 MB, GB at 1024 MB and above with one decimal, trailing ".0" dropped.
export function formatMemory(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / MB;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const text = (mb / 1024).toFixed(1);
  return `${text.endsWith(".0") ? text.slice(0, -2) : text} GB`;
}

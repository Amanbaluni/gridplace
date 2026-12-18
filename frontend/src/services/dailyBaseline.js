// "Dumped today" as a net change since local midnight, frontend-only.
// The first successful stats compute of a local day stores that day's counts
// as the baseline; later computes report current − baseline. Changes made
// while no tab was open, or before the first check of the day, are invisible
// to this measure by construction (it is a net, not a gross placement log).
// Stored under the gridplace- prefix so wipeSaved() clears it with the board.

export const DAILY_STATS_KEY = "gridplace-art-stats";

export function localDayKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const defaultStorage = () => {
  try { return window.localStorage; } catch { return null; }
};

export function loadDailyBaselines(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(DAILY_STATS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.v === 1 && parsed.arts && typeof parsed.arts === "object" ? parsed.arts : {};
  } catch {
    return {};
  }
}

function saveDailyBaselines(arts, storage) {
  try {
    storage?.setItem(DAILY_STATS_KEY, JSON.stringify({ v: 1, arts }));
  } catch { /* storage unavailable: deltas just start at zero next time */ }
}

const countsOf = (c) => ({
  completed: c.completed | 0,
  incorrect: c.incorrect | 0,
  unpainted: c.unpainted | 0,
});

// Records today's compute for one art and returns { baseline, deltas }.
// `key` should be the stable geometry key (see snappedStore.geometryKeyOf).
export function recordDaily(key, { algorithm, paletteVersion, counts }, { storage = defaultStorage(), now = new Date() } = {}) {
  const arts = loadDailyBaselines(storage);
  const day = localDayKey(now);
  const current = countsOf(counts);
  const existing = arts[key];
  const fresh = !existing || existing.day !== day || existing.algorithm !== algorithm || existing.paletteVersion !== paletteVersion;
  const baseline = fresh ? { ...current } : countsOf(existing.baseline ?? current);
  arts[key] = {
    day,
    algorithm,
    paletteVersion,
    baseline,
    last: current,
    updatedAt: now.getTime(),
  };
  saveDailyBaselines(arts, storage);
  return {
    baseline,
    deltas: {
      completed: current.completed - baseline.completed,
      incorrect: current.incorrect - baseline.incorrect,
      unpainted: current.unpainted - baseline.unpainted,
    },
  };
}

export function pruneDailyBaselines(validKeys, { storage = defaultStorage() } = {}) {
  const arts = loadDailyBaselines(storage);
  let changed = false;
  for (const key of Object.keys(arts)) {
    if (!validKeys.has(key)) { delete arts[key]; changed = true; }
  }
  if (changed) saveDailyBaselines(arts, storage);
}

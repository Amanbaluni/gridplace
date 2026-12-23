import { useCallback, useEffect, useState } from "react";

// Activity timeline (prototype): a device-local, capped log of real events —
// stats checks, compare toggles, arts added/imported. Stored pre-rendered
// (title/meta/tone frozen at record time) so the sidebar never recomputes
// history; only the relative time label is derived at render.
const KEY = "gridplace-activity";
const CAP = 30;
let seq = 0;

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && parsed.v === 1 && Array.isArray(parsed.entries)) return parsed.entries.slice(0, CAP);
  } catch { /* corrupt/unavailable storage: start empty */ }
  return [];
}

function save(entries) {
  try { localStorage.setItem(KEY, JSON.stringify({ v: 1, entries: entries.slice(0, CAP) })); } catch { /* in-memory log still applies */ }
}

export function fmtWhen(at, now = Date.now()) {
  const diff = Math.max(0, now - at);
  if (diff < 60_000) return "Just now";
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins} min ago`;
  const d = new Date(at), n = new Date(now);
  const sameDay = d.toDateString() === n.toDateString();
  if (sameDay) return "Earlier today";
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function useActivityLog() {
  const [entries, setEntries] = useState(load);
  const [freshId, setFreshId] = useState(null);

  const record = useCallback((entry) => {
    const e = { id: `a${Date.now()}-${seq++}`, at: Date.now(), ...entry };
    setFreshId(e.id);
    setEntries((prev) => {
      const next = [e, ...prev].slice(0, CAP);
      save(next);
      return next;
    });
    return e.id;
  }, []);

  const recordCheck = useCallback((artId, artName, pct) => record({
    kind: "check", artId, tone: "ok",
    title: `Checked ${artName}`,
    meta: ` · ${Math.round(pct)}% complete`,
  }), [record]);

  const recordChanged = useCallback((names) => {
    if (!names.length) return;
    record({
      kind: "changed", artId: null, tone: "compare",
      title: `${names.length} art${names.length === 1 ? "" : "s"} changed since last check`,
      meta: ` · ${names.join(", ")}`,
    });
  }, [record]);

  const recordAdded = useCallback((artId, artName) => record({
    kind: "added", artId, tone: "accent",
    title: `${artName} added to the board`,
    meta: " · board activity",
  }), [record]);

  const recordImport = useCallback((count) => {
    if (!count) return;
    record({
      kind: "added", artId: null, tone: "accent",
      title: `${count} art${count === 1 ? "" : "s"} imported from backup`,
      meta: " · board activity",
    });
  }, [record]);

  // The fresh pulse runs once per new entry, then the id is consumed.
  useEffect(() => {
    if (!freshId) return undefined;
    const t = setTimeout(() => setFreshId(null), 1600);
    return () => clearTimeout(t);
  }, [freshId]);

  return { entries, freshId, recordCheck, recordChanged, recordAdded, recordImport };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { computeArtStats } from "../services/artStats.js";
import { captureSnappedTemplate, snapSourceFromText } from "../services/captureSnap.js";
import { recordDaily } from "../services/dailyBaseline.js";
import { getSnapped, geometryKeyOf, isStaleRecord } from "../services/snappedStore.js";
import { locateArt } from "../board/model/location.js";

export const STATS_REFRESH_MS = 3 * 60 * 1000;

// Owns one art's stats lifecycle for the open panel: template lookup/capture,
// compute, 3-minute auto-refresh (paused when hidden/offline/saveData), and
// the daily-baseline deltas. All work is aborted when the panel closes, the
// art changes, or the tab goes away — nothing here touches board rendering.
export default function useArtStats(art, open) {
  const [status, setStatus] = useState("idle"); // idle|needs-template|stale|snapping|loading|done|error
  const [result, setResult] = useState(null);
  const [deltas, setDeltas] = useState(null);
  const [progress, setProgress] = useState(null); // {phase:'snapping'|'fetching', done, total}
  const [error, setError] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const recordRef = useRef(null);
  const abortRef = useRef(null);
  const runningRef = useRef(false);
  const lastDoneRef = useRef(0);

  const abortCurrent = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    runningRef.current = false;
  }, []);

  const compute = useCallback(async (record, { manual = false } = {}) => {
    if (!art || !record || runningRef.current) return;
    runningRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("loading");
    setError(null);
    setProgress({ phase: "fetching", done: 0, total: 0 });
    try {
      const stats = await computeArtStats(art, record, {
        signal: controller.signal,
        manual,
        onProgress: (done, total) => setProgress({ phase: "fetching", done, total }),
      });
      if (controller.signal.aborted) return;
      const { deltas: daily } = recordDaily(geometryKeyOf(art), {
        algorithm: record.algorithm,
        paletteVersion: record.paletteVersion,
        counts: stats,
      });
      setResult(stats);
      setDeltas(daily);
      setUpdatedAt(Date.now());
      lastDoneRef.current = Date.now();
      setStatus("done");
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("Art stats failed:", err);
      setError(err?.message || "Stats could not be loaded.");
      setStatus("error");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      runningRef.current = false;
    }
  }, [art]);

  // Initial load when the panel opens (or the art changes under it).
  useEffect(() => {
    if (!open || !art) return undefined;
    let cancelled = false;
    abortCurrent();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opening/switching the panel resets its one-shot stats state
    setResult(null);
    setDeltas(null);
    setError(null);
    recordRef.current = null;
    (async () => {
      const record = await getSnapped(art);
      if (cancelled) return;
      if (!record) {
        setStatus("needs-template");
        return;
      }
      recordRef.current = record;
      if (isStaleRecord(record)) {
        setStatus("stale");
        return;
      }
      await compute(record);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- art identity, not object identity
  }, [open, art?._id]);

  // Auto-refresh while open: every 3 min, paused when hidden/offline/saveData.
  useEffect(() => {
    if (!open || !art) return undefined;
    const canRun = () =>
      !document.hidden &&
      navigator.onLine !== false &&
      !(navigator.connection?.saveData) &&
      status === "done";
    const tick = () => {
      if (canRun()) void compute(recordRef.current, { manual: false });
    };
    const timer = setInterval(tick, STATS_REFRESH_MS);
    const onEligible = () => {
      if (canRun() && Date.now() - lastDoneRef.current >= STATS_REFRESH_MS) {
        void compute(recordRef.current, { manual: false });
      }
    };
    document.addEventListener("visibilitychange", onEligible);
    window.addEventListener("online", onEligible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onEligible);
      window.removeEventListener("online", onEligible);
    };
  }, [open, art, status, compute]);

  // Abort in-flight work on close/unmount.
  useEffect(() => () => abortCurrent(), [abortCurrent]);

  const refresh = useCallback(() => {
    if (recordRef.current) void compute(recordRef.current, { manual: true });
  }, [compute]);

  const useStale = useCallback(() => {
    if (recordRef.current) void compute(recordRef.current, { manual: true });
  }, [compute]);

  // User picked a .wplace file (first capture, or re-snap after stale prompt).
  const chooseFile = useCallback(async (file) => {
    if (!art || !file) return;
    abortCurrent();
    const controller = new AbortController();
    abortRef.current = controller;
    runningRef.current = true;
    setStatus("snapping");
    setError(null);
    setProgress({ phase: "snapping", done: 0, total: art.width * art.height });
    try {
      const text = await file.text();
      if (controller.signal.aborted) return;
      let parsed;
      try { parsed = JSON.parse(text); } catch { throw new Error("That file is not a valid .wplace template."); }
      let located;
      try { located = locateArt(parsed); } catch (err) { throw new Error(err.message || "That file is not a valid .wplace template."); }
      const sameSpot =
        located.tx === art.tx && located.ty === art.ty && located.px === art.px && located.py === art.py &&
        located.width === art.width && located.height === art.height;
      if (!sameSpot) throw new Error("That template is for a different place or size than this art.");
      const source = snapSourceFromText(text);
      if (!source) throw new Error("That file has no template image.");
      const record = await captureSnappedTemplate(art, source, {
        signal: controller.signal,
        onProgress: (done, total) => setProgress({ phase: "snapping", done, total }),
      });
      if (controller.signal.aborted) return;
      recordRef.current = record;
      runningRef.current = false;
      await compute(record, { manual: true });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("Template capture failed:", err);
      setError(err?.message || "The template could not be read.");
      setStatus("error");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      runningRef.current = false;
    }
  }, [art, abortCurrent, compute]);

  return { status, result, deltas, progress, error, updatedAt, refresh, useStale, chooseFile, isStale: status === "stale" };
}

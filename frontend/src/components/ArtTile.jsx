import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { drawArt } from "../utils/tileDrawing.js";
import { createChangeTracker } from "../utils/changeTracker.js";
import { enqueue } from "../utils/workQueue.js";
import { markThumbSourceReady, markThumbSourceStale, registerThumbSource } from "../utils/thumbSource.js";
import { useTileVersion } from "../hooks/useTileVersion.js";
import { useNearScreen } from "../hooks/useNearScreen.js";
import { MAX_ART_SIDE } from "../board/model/limits.js";
// Tile styles live in styles/board-canvas.css (imported by main.jsx).

const RETRY_MS = [4000, 8000, 16000, 30000];   // when a tile didn't load: try again after these waits
const MAX_RETRIES = 8;   // a permanently missing tile goes quiet after this many retries (the next
                         // tile-version tick starts a fresh ladder); without a cap a dead tile
                         // would re-request every 30s for the whole session

// Change tracking holds two full-size canvases per art. The tracker runs whenever the art is
// in the tracked (memory-budget) set — Compare only decides whether marks are shown, never
// whether they accumulate — and unmounting (leaving the tracked set) hands the memory back.
// The tracker is created inside the effect (not in state) so React's development double-mount gets a
// fresh one for the second mount instead of reusing a disposed tracker. The overlay is visual
// only: tainted canvases cannot be read back, so the numeric changed state comes from Worker
// ETag polls (services/statsScheduler.js), never from this tracker.
function ChangeWatcher({ canvasRef, tileRef, lastDraw, trackerRef, view, art }) {
  useEffect(() => {
    let cancelled = false;
    let baselines = null;
    const loadBaselines = () => (baselines ??= import("../services/baselines.js"));
    const tracker = createChangeTracker({
      isGliding: () => !!view?.isAnimating(),
      // Rolling last-hour baseline: the scheduler's latest stored snapshot for this art.
      getHourlyBaseline: async () => {
        const m = await loadBaselines();
        const snap = await m.getBaseline(art);
        return snap ? m.baselineCanvas(snap) : null;
      },
    });
    trackerRef.current = tracker;
    // Seed from the snapshot taken by the last stats compute before this session, so marks
    // on open show changes since the site was last closed. No snapshot (or a compare got
    // there first) falls back to the first-frame baseline: changes since session open.
    loadBaselines().then(async (m) => {
      if (cancelled) return;
      const snap = await m.getBaseline(art);
      if (!cancelled && snap) tracker.seedBaseline(m.baselineCanvas(snap));
    }).catch(() => {});
    const drawn = lastDraw.current;
    // Seeding is a full-size copy per art; the queue spreads those copies over several frames instead
    // of freezing the page while Changes is switched on.
    if (drawn) enqueue(() => tracker.recordFrame(canvasRef.current, drawn.token, drawn.loaded, drawn.missing));
    tileRef.current?.appendChild(tracker.overlay);
    return () => {
      cancelled = true;
      tracker.overlay.remove();
      tracker.dispose();
      if (trackerRef.current === tracker) trackerRef.current = null;
    };
  }, [trackerRef, canvasRef, tileRef, lastDraw]);

  return null;
}

// One art. It never positions itself: the Board owns every tile's size and place (and animates
// them with transforms), which is why this component only re-renders when something about the
// art itself changes, not when the board moves, zooms or is rearranged. Until its first picture
// has been drawn the tile carries the "loading" class (a shimmer); like the other classes the Board
// and this component toggle, it is changed on the element, never through `className`.
function ArtTile({ art, tracked, changed = false, flashKey = 0, showChanges, selected, register, view }) {
  const canvasRef = useRef(null);
  const tileRef = useRef(null);
  const trackerRef = useRef(null);
  const lastDraw = useRef(null);   // what the canvas currently holds, so a new tracker can start from it
  const drawToken = useRef(0);     // unique per completed draw, so a successful retry still counts

  const { _id, name, tx, ty, px, py, width, height } = art;
  const version = useTileVersion(_id);
  const nearLevel = useNearScreen(tileRef);          // 2 on screen, 1 near, 0 far
  const near = nearLevel > 0;

  const setTile = useCallback((element) => {
    tileRef.current = element;
    register(_id, element);
  }, [register, _id]);

  // The My arts drawer copies this canvas for its thumbnail, so all it needs to know is which canvas
  // belongs to the art and whether a complete draw has landed on it. This lasts for the tile's life,
  // unlike the draw effect below, which comes and goes with the tile's place and visibility.
  useEffect(() => {
    const canvas = canvasRef.current;
    return canvas ? registerThumbSource(_id, canvas) : undefined;
  }, [_id]);

  // Redraws when the location or the version changes (while the art is near the screen, so what you see
  // stays live without loading what you can't). Moving or resizing must not reload tiles. A tile that
  // failed to load is retried with growing waits.
  useEffect(() => {
    if (!near) return undefined;
    let cancelled = false, timer = 0, attempt = 0, runId = 0;
    const canvas = canvasRef.current;
    const run = () => {
      const id = ++runId;
      // A new size wipes the canvas, so the drawer's copy is stale from here until the draw finishes.
      if (canvas.width !== width || canvas.height !== height) markThumbSourceStale(_id, canvas);
      // On screen is priority 0, near (the observer's 25% margin) is 1: the tiles that are about to be
      // seen go before the ones that are not.
      drawArt(canvas, { tx, ty, px, py, width, height }, version, true, 2 - nearLevel,
        () => !cancelled && id === runId).then(({ complete, loaded, missing, refused, cancelled: stopped }) => {
        // A cancelled draw (a superseded version, or a wave that was dropped) is not a failure: the
        // retry ladder must not turn it into a storm of requests for tiles nobody is waiting for.
        if (cancelled || stopped) return;
        tileRef.current?.classList.remove("loading");   // the first attempt is over; later refreshes redraw quietly
        if (refused) {
          // Defence in depth: document validation already caps an art at MAX_ART_SIDE per side, but a
          // canvas allocation the page cannot refuse is worse than a blank tile. Say so once, on the
          // element (a data attribute, so it is inspectable and testable) and in the console.
          const tile = tileRef.current;
          if (tile && !tile.dataset.drawFailure) {
            tile.dataset.drawFailure = "too-big";
            console.warn(`Art "${name}" is larger than the ${MAX_ART_SIDE} px display cap and was not drawn.`);
          }
          return;
        }
        if (!complete && attempt < MAX_RETRIES) {
          // Record only complete pictures (or the final partial once retries exhaust): a complete
          // redraw repaints every area from the same tiles, so the endpoint diff vs the baseline is
          // identical without flatten-copying + comparing every partial attempt during load.
          timer = setTimeout(run, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
          return;
        }
        const token = ++drawToken.current;   // a successful retry is a new picture, even at the same version
        lastDraw.current = { version, token, loaded, missing };
        // Only a complete draw is safe to snapshot: while tiles are missing the canvas still has
        // blank parts, and the list should keep its placeholder rather than copy those.
        if (complete) markThumbSourceReady(_id, canvas);
        // Comparing pictures is heavy for big arts, so it waits for a quiet moment.
        if (tracked) enqueue(() => { if (!cancelled && id === runId) trackerRef.current?.recordFrame(canvas, token, loaded, missing); });
      }).catch(() => {
        // A rejected draw (canvas allocation, decode) is just an incomplete draw:
        // clear the loading state and climb the same retry ladder, never strand it.
        if (cancelled) return;
        tileRef.current?.classList.remove("loading");
        if (attempt < MAX_RETRIES) timer = setTimeout(run, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
      });
    };
    run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [_id, name, tx, ty, px, py, width, height, version, near, nearLevel, tracked]);

  // List/activity/overview jumps flash an expanding ring on this tile
  // (prototype tileFlash); retriggered per pick via flashKey.
  useEffect(() => {
    if (!flashKey) return undefined;
    const el = tileRef.current;
    if (!el) return undefined;
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
    const t = setTimeout(() => el.classList.remove("flash"), 800);
    return () => clearTimeout(t);
  }, [flashKey]);

  // Compare is display-only: marks accumulate since the baseline was seeded (last close's
  // snapshot, rotating hourly) and are NOT reset when Compare is toggled on/off.

  // Toggled on the element instead of through `className`: Board.jsx adds "is-focus" to this same
  // element directly, and a changing className would wipe it.
  useLayoutEffect(() => {
    const tile = tileRef.current;
    if (!tile) return;
    tile.classList.toggle("showing-changes", showChanges);
    // Compare layer: arts with pixel changes since their last stats check
    // (`changed`, from Worker ETag polls) carry the amber outline + full
    // opacity; the board CSS dims the rest. Pixel-inversion marks are the
    // tracker's own overlay, shown by the same class.
    tile.classList.toggle("compare-on", showChanges && changed);
  }, [showChanges, changed]);

  return (
    <div
      className="art-tile loading"
      id={`art-${_id}`}
      role="option"
      aria-selected={!!selected}
      aria-label={`${name}, ${width} by ${height} pixels`}
      data-id={_id}
      ref={setTile}
    >
      <canvas ref={canvasRef} className="art-canvas" aria-hidden="true" />
      <span className="loading-label" aria-hidden="true">Loading</span>
      {tracked && (
        <ChangeWatcher canvasRef={canvasRef} tileRef={tileRef} lastDraw={lastDraw} trackerRef={trackerRef} view={view} art={art} />
      )}
    </div>
  );
}

export default memo(ArtTile);

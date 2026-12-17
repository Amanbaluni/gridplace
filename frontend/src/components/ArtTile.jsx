import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { drawArt } from "../utils/tileDrawing.js";
import { createChangeTracker } from "../utils/changeTracker.js";
import { enqueue } from "../utils/workQueue.js";
import { markThumbSourceReady, markThumbSourceStale, registerThumbSource } from "../utils/thumbSource.js";
import { useTileVersion } from "../hooks/useTileVersion.js";
import { useNearScreen } from "../hooks/useNearScreen.js";
import { MAX_ART_SIDE } from "../board/model/limits.js";
import "../styles/arttile.css";

const RETRY_MS = [4000, 8000, 16000, 30000];   // when a tile didn't load: try again after these waits
const MAX_RETRIES = 8;   // a permanently missing tile goes quiet after this many retries (the next
                         // tile-version tick starts a fresh ladder); without a cap a dead tile
                         // would re-request every 30s for the whole session

// Change tracking holds two full-size canvases per art. It exists only while Changes is on: mounting
// this child creates the tracker and puts its overlay in the tile, unmounting hands the memory back.
// The tracker is created inside the effect (not in state) so React's development double-mount gets a
// fresh one for the second mount instead of reusing a disposed tracker.
function ChangeWatcher({ canvasRef, tileRef, lastDraw, trackerRef, tintKey }) {
  useEffect(() => {
    const tracker = createChangeTracker();
    trackerRef.current = tracker;
    const drawn = lastDraw.current;
    // Seeding is a full-size copy per art; the queue spreads those copies over several frames instead
    // of freezing the page while Changes is switched on.
    if (drawn) enqueue(() => tracker.recordFrame(canvasRef.current, drawn.token, drawn.loaded, drawn.missing));
    tileRef.current?.appendChild(tracker.overlay);
    return () => {
      tracker.overlay.remove();
      tracker.dispose();
      if (trackerRef.current === tracker) trackerRef.current = null;
    };
  }, [trackerRef, canvasRef, tileRef, lastDraw]);

  // A theme switch recolours the accumulated overlay in place (the tracker resolves the live tint
  // itself, so tintKey is only the trigger); a fresh tracker would throw the marks away. Skipped
  // on the mount render: a brand-new tracker's overlay is still the unsized 1×1 placeholder, and
  // retinting it paints that single pixel in the changed colour — stretched over the whole tile
  // by CSS, that was the "everything flashes the changed colour on Compare-on" bug.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    trackerRef.current?.retint?.();
  }, [tintKey, trackerRef]);

  return null;
}

// One art. It never positions itself: the Board owns every tile's size and place (and animates
// them with transforms), which is why this component only re-renders when something about the
// art itself changes, not when the board moves, zooms or is rearranged. Until its first picture
// has been drawn the tile carries the "loading" class (a shimmer); like the other classes the Board
// and this component toggle, it is changed on the element, never through `className`.
function ArtTile({ art, tracked, tintKey, showChanges, selected, register }) {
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
          timer = setTimeout(run, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
          if (attempt === 1) return;   // give a missing tile one retry before treating it as blank
        }
        const token = ++drawToken.current;   // a successful retry is a new picture, even at the same version
        lastDraw.current = { version, token, loaded, missing };
        // Only a complete draw is safe to snapshot: while tiles are missing the canvas still has
        // blank parts, and the list should keep its placeholder rather than copy those.
        if (complete) markThumbSourceReady(_id, canvas);
        // Comparing pictures is heavy for big arts, so it waits for a quiet moment.
        if (tracked) enqueue(() => { if (!cancelled && id === runId) trackerRef.current?.recordFrame(canvas, token, loaded, missing); });
      });
    };
    run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [_id, name, tx, ty, px, py, width, height, version, near, nearLevel, tracked]);

  // Toggled on the element instead of through `className`: Board.jsx adds "is-focus" to this same
  // element directly, and a changing className would wipe it.
  useLayoutEffect(() => {
    const tile = tileRef.current;
    if (!tile) return;
    tile.classList.toggle("showing-changes", showChanges);
  }, [showChanges]);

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
      {showChanges && tracked && (
        <ChangeWatcher canvasRef={canvasRef} tileRef={tileRef} lastDraw={lastDraw} trackerRef={trackerRef} tintKey={tintKey} />
      )}
    </div>
  );
}

export default memo(ArtTile);

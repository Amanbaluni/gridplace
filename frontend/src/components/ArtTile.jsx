import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { drawArt } from "../utils/tileDrawing.js";
import { createChangeTracker } from "../utils/changeTracker.js";
import { enqueue } from "../utils/workQueue.js";
import { useTileVersion } from "../hooks/useTileVersion.js";
import { useNearScreen } from "../hooks/useNearScreen.js";
import "../styles/arttile.css";

const RETRY_MS = [4000, 8000, 16000, 30000];   // when a tile didn't load: try again after these waits

// Change tracking holds two full-size canvases per art. It exists only while Changes is on: mounting
// this child creates the tracker and puts its overlay in the tile, unmounting hands the memory back.
// The tracker is created inside the effect (not in state) so React's development double-mount gets a
// fresh one for the second mount instead of reusing a disposed tracker.
function ChangeWatcher({ canvasRef, tileRef, lastDraw, trackerRef }) {
  useEffect(() => {
    const tracker = createChangeTracker();
    trackerRef.current = tracker;
    const drawn = lastDraw.current;
    // Seeding is a full-size copy per art; the queue spreads those copies over several frames instead
    // of freezing the page while Changes is switched on.
    if (drawn) enqueue(() => tracker.recordFrame(canvasRef.current, drawn.version, drawn.loaded, drawn.missing));
    tileRef.current?.appendChild(tracker.overlay);
    return () => {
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
function ArtTile({ art, tracked, showChanges, dragging, resizing, register }) {
  const canvasRef = useRef(null);
  const tileRef = useRef(null);
  const trackerRef = useRef(null);
  const lastDraw = useRef(null);   // what the canvas currently holds, so a new tracker can start from it

  const { _id, tx, ty, px, py, width, height } = art;
  const version = useTileVersion(_id);
  const near = useNearScreen(tileRef);

  const setTile = useCallback((element) => {
    tileRef.current = element;
    register(_id, element);
  }, [register, _id]);

  // Redraws when the location or the version changes (while the art is near the screen, so what you see
  // stays live without loading what you can't). Moving or resizing must not reload tiles. A tile that
  // failed to load is retried with growing waits.
  useEffect(() => {
    if (!near) return undefined;
    let cancelled = false, timer = 0, attempt = 0;
    const canvas = canvasRef.current;
    const run = () => {
      drawArt(canvas, { tx, ty, px, py, width, height }, version, true).then(({ complete, loaded, missing }) => {
        if (cancelled) return;
        tileRef.current?.classList.remove("loading");   // the first attempt is over; later refreshes redraw quietly
        if (!complete) {
          timer = setTimeout(run, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
          if (attempt === 1) return;   // give a missing tile one retry before treating it as blank
        }
        lastDraw.current = { version, loaded, missing };
        // Comparing pictures is heavy for big arts, so it waits for a quiet moment.
        if (tracked) enqueue(() => { if (!cancelled) trackerRef.current?.recordFrame(canvas, version, loaded, missing); });
      });
    };
    run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tx, ty, px, py, width, height, version, near, tracked]);

  // Toggled on the element instead of through `className`: Board.jsx adds "is-focus" to this same
  // element directly, and a changing className would wipe it.
  useLayoutEffect(() => {
    const tile = tileRef.current;
    if (!tile) return;
    tile.classList.toggle("dragging", dragging);
    tile.classList.toggle("resizing", resizing);
    tile.classList.toggle("showing-changes", showChanges);
  }, [dragging, resizing, showChanges]);

  return (
    <div className="art-tile loading" data-id={_id} ref={setTile}>
      <canvas ref={canvasRef} className="art-canvas" role="img" aria-label={art.name} />
      {showChanges && tracked && (
        <ChangeWatcher canvasRef={canvasRef} tileRef={tileRef} lastDraw={lastDraw} trackerRef={trackerRef} />
      )}
    </div>
  );
}

export default memo(ArtTile);

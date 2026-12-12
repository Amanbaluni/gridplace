import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { drawArt } from "../utils/tileDrawing.js";
import { createChangeTracker, REMEMBERED_UPDATES } from "../utils/changeTracker.js";
import { enqueue } from "../utils/workQueue.js";
import { useTileVersion } from "../hooks/useTileVersion.js";
import "../styles/arttile.css";

// Comparing every refresh with the one before needs a full extra copy of the picture, so very big arts
// (a few million pixels) stay live but don't keep a change history.
const TRACK_MAX_PIXELS = 4_000_000;
const RETRY_MS = [4000, 8000, 16000, 30000];   // when a tile didn't load: try again after these waits

// One art. It never positions itself: the Board owns every tile's size and place (and animates
// them with transforms), which is why this component only re-renders when something about the
// art itself changes, not when the board moves, zooms or is rearranged. Until its first picture
// has been drawn the tile carries the "loading" class (a shimmer); like the other classes the Board
// and this component toggle, it is changed on the element, never through `className`.
function ArtTile({ art, showChanges, dragging, resizing, register }) {
  const canvasRef = useRef(null);
  const tileRef = useRef(null);
  const [changeTracker] = useState(createChangeTracker);   // lives in memory only, so it is lost on reload

  const { _id, tx, ty, px, py, width, height } = art;
  const version = useTileVersion();

  const setTile = useCallback((element) => {
    tileRef.current = element;
    register(_id, element);
  }, [register, _id]);

  // Redraws when the location or the version changes (every art, on screen or not, so all of them stay
  // live). Moving or resizing must not reload tiles. A tile that failed to load is retried with growing waits.
  useEffect(() => {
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
        if (width * height > TRACK_MAX_PIXELS) return;
        // comparing pictures is heavy for big arts, so it waits for a quiet moment
        enqueue(() => { if (!cancelled) changeTracker.recordFrame(canvas, version, loaded, missing); });
      });
    };
    run();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tx, ty, px, py, width, height, version, changeTracker]);

  // The change overlays are only in the page while they are shown (oldest first, newest on top).
  useEffect(() => {
    const tile = tileRef.current;
    if (!showChanges || !tile) return undefined;
    const layers = [];
    for (let age = REMEMBERED_UPDATES - 1; age >= 0; age--) {
      const layer = changeTracker.overlays[age];
      tile.appendChild(layer);
      layers.push(layer);
    }
    return () => layers.forEach((layer) => layer.remove());
  }, [showChanges, changeTracker]);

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
      <canvas ref={canvasRef} className="art-canvas" />
    </div>
  );
}

export default memo(ArtTile);
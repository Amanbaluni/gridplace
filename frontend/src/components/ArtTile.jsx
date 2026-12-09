import { useEffect, useRef, useState } from "react";
import { drawArt } from "../utils/tileDrawing.js";
import { fitRect, rectStyle } from "../utils/layout.js";
import { createChangeTracker, REMEMBERED_UPDATES } from "../utils/changeTracker.js";
import { useTileVersion } from "../hooks/useTileVersion.js";
import "../styles/arttile.css";

// Overlay layers from the oldest to the newest, so the newest is painted on top.
const OVERLAY_AGES = Array.from({ length: REMEMBERED_UPDATES }, (_, age) => age).reverse();

export default function ArtTile({
  art, rect, isFront, highlighted, dragging, offset, resizing, showChanges,
  onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onResizeDown,
}) {
  const canvasRef = useRef(null);
  const overlayRefs = useRef([]);          // overlayRefs.current[age]: age 0 is the newest update
  const [changeTracker] = useState(createChangeTracker);   // lives in memory only, so it is lost on reload

  const { tx, ty, px, py, width, height } = art;
  const version = useTileVersion();

  // Redraws when the location or the version changes. Moving or resizing must not reload tiles.
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    drawArt(canvas, { tx, ty, px, py, width, height }, version).then((allTilesLoaded) => {
      // an update with missing tiles would look like a huge change, so it is not recorded
      if (cancelled || !allTilesLoaded) return;
      changeTracker.recordFrame(canvas, version, overlayRefs.current);
    });
    return () => { cancelled = true; };
  }, [tx, ty, px, py, width, height, version, changeTracker]);

  const classes = ["art-tile"];
  if (dragging) classes.push("dragging");
  if (resizing) classes.push("resizing");
  if (highlighted) classes.push("highlighted");
  if (isFront) classes.push("is-front");
  if (showChanges) classes.push("show-changes");

  return (
    <div
      className={classes.join(" ")}
      style={{
        // `rect` is the art's whole cell; the tile is only the part the art covers, so its
        // border, highlight, shadow and resize handle all match the art exactly
        ...rectStyle(fitRect(rect, width / height)),
        zIndex: dragging ? 30 : isFront ? 10 : 1,
        transform: dragging ? `translate(${offset.dx}px, ${offset.dy}px)` : undefined,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <canvas ref={canvasRef} className="art-canvas" />
      {OVERLAY_AGES.map((age) => (
        <canvas
          key={age}
          ref={(element) => { overlayRefs.current[age] = element; }}
          className={`change-layer age-${age}`}
        />
      ))}
      <span className="resize-handle" onPointerDown={onResizeDown} />
    </div>
  );
}
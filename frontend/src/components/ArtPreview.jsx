import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { drawArt } from "../utils/tileDrawing.js";
import { versionFor } from "../services/tileRefresh.js";

// Shows what an art looks like on the canvas right now. Renders nothing until there is an art.
export default function ArtPreview({ art }) {
  const canvasRef = useRef(null);
  const [drawn, setDrawn] = useState(null);   // the art whose picture is on the canvas
  const drawToken = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!art || !canvas) return undefined;
    let cancelled = false;
    const id = ++drawToken.current;
    // Priority 1: a preview the user asked for goes ahead of the far arts, but never in front of the
    // board's own tiles. An art with an id has a refresh slot, so its preview asks for the same tile
    // the board will, instead of caching a second copy under an unversioned key.
    const version = art._id ? versionFor(art._id) : "";
    drawArt(canvas, art, version, false, 1, () => !cancelled && id === drawToken.current).then((result) => {
      // Picking another file before this one finishes must not set state for the old art, set state
      // after the dialog closed, or let an older draw win over a newer one.
      if (cancelled || result.cancelled || id !== drawToken.current) return;
      setDrawn(art);
    }).catch(() => {
      // A rejected draw must not leave the spinner turning forever.
      if (!cancelled && id === drawToken.current) setDrawn(art);
    });
    return () => { cancelled = true; };
  }, [art]);

  if (!art) return null;

  return (
    <div className="relative mt-2 grid shrink-0 place-items-center rounded-ctl bg-surface-2 p-2">
      <canvas ref={canvasRef} className="preview-canvas block max-h-[120px] max-w-full [image-rendering:pixelated]" />
      {drawn !== art && <LoaderCircle className="absolute size-6 animate-spin text-accent" aria-hidden="true" />}
    </div>
  );
}

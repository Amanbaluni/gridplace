import { useEffect, useRef } from "react";
import { drawArt } from "../utils/tileDrawing.js";

// Shows what an art looks like on the canvas right now. Renders nothing until there is an art.
export default function ArtPreview({ art }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (art && canvasRef.current) drawArt(canvasRef.current, art);
  }, [art]);

  if (!art) return null;

  return (
    <div className="preview">
      <canvas ref={canvasRef} style={{ imageRendering: "pixelated", maxWidth: "100%", maxHeight: 280 }} />
    </div>
  );
}

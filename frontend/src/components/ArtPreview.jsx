import { useEffect, useRef, useState } from "react";
import { drawArt } from "../utils/tileDrawing.js";

// Shows what an art looks like on the canvas right now. Renders nothing until there is an art.
export default function ArtPreview({ art }) {
  const canvasRef = useRef(null);
  const [drawn, setDrawn] = useState(null);   // the art whose picture is on the canvas

  useEffect(() => {
    if (art && canvasRef.current) drawArt(canvasRef.current, art).then(() => setDrawn(art));
  }, [art]);

  if (!art) return null;

  return (
    <div className="preview">
      <canvas ref={canvasRef} style={{ imageRendering: "pixelated", maxWidth: "100%", maxHeight: 280 }} />
      {drawn !== art && <span className="spinner" />}
    </div>
  );
}
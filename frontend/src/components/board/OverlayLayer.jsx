// The chrome drawn on screen rather than inside the zoomed board, so it keeps the same thin, sharp
// lines at any zoom: the hover and selection outlines, the four resize grips, the art's name, and
// the snap guides.
//
// Like the ghost, the guides are always mounted (hidden) and positioned by DragSession, so a drag
// never has to re-render React for them. The ref maps are stable (see Board.jsx), so a re-render
// never detaches the elements.
const CORNERS = ["tl", "tr", "bl", "br"];   // top-left, top-right, bottom-left, bottom-right: each can resize the art

export default function OverlayLayer({ setOverlay, setHandle, setGuide, guideCount }) {
  return (
    <>
      <div className="outline hover" ref={setOverlay.hover} />
      <div className="outline select" ref={setOverlay.select} />
      {CORNERS.map((corner) => (
        <div key={corner} className="resize-handle" data-corner={corner} ref={setHandle[corner]} aria-hidden="true" />
      ))}
      <div className="name-tag" ref={setOverlay.tag} />
      {Array.from({ length: guideCount }, (_, i) => (
        <div key={i} className="guide" hidden ref={setGuide[i]} />
      ))}
    </>
  );
}

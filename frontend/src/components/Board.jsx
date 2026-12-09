import { useEffect, useMemo, useRef, useState } from "react";
import ArtTile from "./ArtTile.jsx";
import { LayersIcon } from "./Icons.jsx";
import { BOARD_RATIO, aspectMap, clamp, computeRects, fitRect, moveLeaf, rectStyle, resizeLeaf } from "../utils/layout.js";

const DRAG_THRESHOLD = 4; // pixels a press has to move before it counts as a drag
const TOUCH_THRESHOLD = 10;
const MAX_ZOOM = 24;

// The view is the zoom (z, 1 = whole board) and the pan (x, y) as fractions of the board size.
// The board is never allowed to leave an empty margin: you can't pan past its edges.
const clampView = ({ z, x, y }) => ({ z, x: clamp(x, 1 - z, 0), y: clamp(y, 1 - z, 0) });
const WHOLE_BOARD = { z: 1, x: 0, y: 0 };

// While you drag or resize, `live` holds the layout the
// board WOULD have if you let go now, so the other arts move out of the way as you go.
// Scroll to zoom towards the pointer. Hold Ctrl (or Cmd) and drag to move around.
export default function Board({ arts, tree, frontId, highlightedId, showChanges, onFront, onCommit }) {
  const boardRef = useRef(null);   // the window onto the board: fixed size, never transformed
  const viewRef = useRef(null);    // the board itself: scaled and moved by the zoom
  const gesture = useRef(null);
  const pan = useRef(null);
  const frame = useRef(0);        // pending animation frame of a drag / resize update
  const touches = useRef(new Map());   // fingers currently on the board: pointerId -> { x, y }
  const pinch = useRef(null);          // set while two fingers are down: the zoom gesture
  const [live, setLive] = useState(null); // { tree, dragId, dx, dy, start } or { tree, resizeId }
  const [view, setView] = useState(WHOLE_BOARD);
  const [panning, setPanning] = useState(false);
  const [ctrlHeld, setCtrlHeld] = useState(false);

  const aspects = useMemo(() => aspectMap(arts), [arts]);
  const shown = live ? live.tree : tree;
  const rects = useMemo(() => (shown ? computeRects(shown) : new Map()), [shown]);

  function stopFrame() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }

  function cancel() {
    stopFrame();
    gesture.current = null;
    setLive(null);
  }

  // never leave a frame pending after the board goes away
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // Esc abandons a drag or resize
  useEffect(() => {
    if (!live) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      gesture.current = null;
      setLive(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [live]);

  // scroll wheel: zoom towards the pointer (the point under it stays under it)
  useEffect(() => {
    const el = boardRef.current;
    const onWheel = (e) => {
      e.preventDefault();               // also stops Ctrl+scroll from zooming the whole page
      const box = el.getBoundingClientRect();
      const px = (e.clientX - box.left) / box.width;
      const py = (e.clientY - box.top) / box.height;
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setView((v) => {
        const z = clamp(v.z * Math.exp(-delta * 0.0015), 1, MAX_ZOOM);
        const k = z / v.z;
        return clampView({ z, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });   // React's onWheel can't preventDefault
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // show a "grab" hand while Ctrl / Cmd is held
  useEffect(() => {
    const sync = (e) => setCtrlHeld(e.ctrlKey || e.metaKey);
    const off = () => setCtrlHeld(false);
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("blur", off);
    };
  }, []);

  // ---- two fingers: pinch to zoom and drag to pan at the same time. These run in the capture
  // phase so they see every finger, even one that landed on an art (which captures its pointer).
  const fingers = () => [...touches.current.values()];

  function trackDown(e) {
    if (e.pointerType !== "touch") return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size !== 2) return;
    // a second finger turns whatever the first one was doing into a pinch
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    gesture.current = null;
    pan.current = null;
    setLive(null);
    setPanning(false);
    const [a, b] = fingers();
    const box = boardRef.current.getBoundingClientRect();
    const mx = ((a.x + b.x) / 2 - box.left) / box.width;
    const my = ((a.y + b.y) / 2 - box.top) / box.height;
    pinch.current = {
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: view.z,
      wx: (mx - view.x) / view.z, wy: (my - view.y) / view.z,   // the board point between the fingers
    };
  }

  function trackMove(e) {
    const t = touches.current.get(e.pointerId);
    if (!t) return;
    t.x = e.clientX;
    t.y = e.clientY;
    const p = pinch.current;
    if (!p) return;
    const [a, b] = fingers();
    const box = boardRef.current.getBoundingClientRect();
    const mx = ((a.x + b.x) / 2 - box.left) / box.width;
    const my = ((a.y + b.y) / 2 - box.top) / box.height;
    const z = clamp(p.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / p.d0), 1, MAX_ZOOM);
    setView(clampView({ z, x: mx - p.wx * z, y: my - p.wy * z }));   // that point stays between the fingers
  }

  function trackUp(e) {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
  }

  // ---- drag empty space (or Ctrl + drag anywhere) to move around the zoomed board
  function panStart(e) {
    const onBackground = e.target === e.currentTarget || e.target === viewRef.current;
    if (pinch.current || e.button !== 0 || !(onBackground || e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x0: e.clientX, y0: e.clientY, view };
    setPanning(true);
  }

  function panMove(e) {
    const p = pan.current;
    if (!p || pinch.current) return;
    const box = boardRef.current.getBoundingClientRect();
    setView(clampView({
      z: p.view.z,
      x: p.view.x + (e.clientX - p.x0) / box.width,
      y: p.view.y + (e.clientY - p.y0) / box.height,
    }));
  }

  function panEnd() {
    pan.current = null;
    setPanning(false);
  }

  // ---- dragging and resizing arts
  function begin(e, art, type) {
    if (e.ctrlKey || e.metaKey) return;   // that is a pan, the board handles it
    if (e.button !== 0 || !tree || pinch.current) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    onFront(art._id);
    gesture.current = {
      type, id: art._id, x0: e.clientX, y0: e.clientY,
      base: tree, start: rects.get(art._id), moved: false, latest: null,
      threshold: e.pointerType === "touch" ? TOUCH_THRESHOLD : DRAG_THRESHOLD,   // fingers wobble more
    };
  }

  // The layout search is expensive with many arts, so pointer moves only remember where the
  // pointer is and the layout is worked out at most once per frame.
  function move(e) {
    const g = gesture.current;
    if (!g) return;
    g.pointer = { x: e.clientX, y: e.clientY };
    if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; step(); });
  }

  function step() {
    const g = gesture.current;
    if (!g || !g.pointer) return;
    // the board's box on screen, already scaled by the zoom, so the maths below works at any zoom
    const box = viewRef.current.getBoundingClientRect();
    const dx = g.pointer.x - g.x0;
    const dy = g.pointer.y - g.y0;

    if (g.type === "move") {
      if (!g.moved && Math.hypot(dx, dy) < g.threshold) return;
      g.moved = true;
      // where the art's centre is now, so it doesn't jump when you grab it near a corner
      const point = {
        u: g.start.x + g.start.w / 2 + dx / box.width,
        v: g.start.y + g.start.h / 2 + dy / box.height,
      };
      g.latest = moveLeaf(g.base, g.id, point);
      // the tile sits inside the zoomed board, so a screen distance is z times too long there
      setLive({ tree: g.latest, dragId: g.id, dx: dx / view.z, dy: dy / view.z, start: g.start });
    } else {
      // Scale the art itself (its own proportions, as drawn inside the cell), so the cell it is
      // given fits it with as little empty space around it as possible.
      const aspect = aspects.get(g.id) || 1;
      const visW = Math.min(g.start.w, (g.start.h * aspect) / BOARD_RATIO);
      const visH = (visW * BOARD_RATIO) / aspect;
      const k = (dx / (visW * box.width) + dy / (visH * box.height)) / 2;
      const scale = Math.max(0.05, 1 + k);
      g.moved = true;
      g.latest = resizeLeaf(g.base, g.id, visW * scale, visH * scale);
      setLive({ tree: g.latest, resizeId: g.id });
    }
  }

  function end() {
    stopFrame();
    step();                 // apply the final pointer position before letting go
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    setLive(null);
    if (g.moved && g.latest && g.latest !== g.base) onCommit(g.latest);
  }

  const cell = live?.dragId ? rects.get(live.dragId) : null;
  const ghost = cell ? fitRect(cell, aspects.get(live.dragId) || 1) : null;
  const zoomed = view.z > 1.001;

  const classes = ["board"];
  if (zoomed) classes.push("zoomed");
  if (panning) classes.push("panning");
  else if (ctrlHeld) classes.push("pan-mode");

  return (
    <div className="board-wrap">
      <div
        className={classes.join(" ")}
        ref={boardRef}
        onPointerDownCapture={trackDown}
        onPointerMoveCapture={trackMove}
        onPointerUpCapture={trackUp}
        onPointerCancelCapture={trackUp}
        onPointerDown={panStart}
        onPointerMove={panMove}
        onPointerUp={panEnd}
        onPointerCancel={panEnd}
      >
        <div
          className="board-view"
          ref={viewRef}
          style={{
            transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.z})`,
            "--z": view.z,   // lets borders and handles stay the same size on screen when zoomed
          }}
        >
          {tree && arts.map((art) => {
            const dragging = live?.dragId === art._id;
            const rect = dragging ? live.start : rects.get(art._id);
            if (!rect) return null;
            return (
              <ArtTile
                key={art._id}
                art={art}
                rect={rect}
                isFront={frontId === art._id}
                highlighted={highlightedId === art._id}
                showChanges={showChanges}
                dragging={dragging}
                offset={dragging ? live : null}
                resizing={live?.resizeId === art._id}
                onPointerDown={(e) => begin(e, art, "move")}
                onResizeDown={(e) => begin(e, art, "resize")}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={cancel}
              />
            );
          })}
          {/* where the dragged art will land */}
          {ghost && <div className="art-ghost" style={rectStyle(ghost)} />}
        </div>
        {arts.length === 0 && (
          <div className="board-empty">
            <div className="empty-card">
              <div className="empty-icon"><LayersIcon /></div>
              <h1>Your board is empty</h1>
              <p>Add a <kbd>.wplace</kbd> file to pin your first art. Scroll to zoom, <kbd>Ctrl</kbd> + drag to pan.</p>
            </div>
          </div>
        )}
      </div>

      {zoomed && (
        <button className="zoom-reset" onClick={() => setView(WHOLE_BOARD)}>
          {Math.round(view.z * 100)}% · show whole board
        </button>
      )}
    </div>
  );
}
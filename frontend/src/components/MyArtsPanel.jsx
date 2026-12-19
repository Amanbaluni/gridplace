import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloseIcon, LayersIcon, SortNameIcon, SortNewestIcon, SortSizeIcon, TrashIcon, UndoIcon } from "./Icons.jsx";
import { enqueue } from "../utils/workQueue.js";
import { getThumbSource } from "../utils/thumbSource.js";
import { captureThumb } from "../utils/thumbCapture.js";
import { boardMemory } from "../board/model/memory.js";
import MemoryMeter from "./MemoryMeter.jsx";

const THUMB_RETRY_MS = 400;    // how often to look again while the art is still painting
const THUMB_WAIT_MS = 16000;   // ...and when to stop and leave the placeholder instead
const THUMB_LOADING_MS = 180;  // a click's loading state: visible, but never a flicker

// The picture in a row. It copies the art's own board canvas — one drawImage, no tile request — so
// the first snapshot is taken when the drawer opens, and after that it stays put until the row is
// clicked. Off-screen arts are never drawn at all, so their rows keep the placeholder.
function PanelThumb({ id, name, open }) {
  const canvasRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const busy = useRef(false);
  const loadingTimer = useRef(0);

  // One capture attempt, on the shared queue: a hundred rows must not copy a hundred arts in one
  // frame. False means there is nothing to copy yet: no canvas, a blank one, or one whose first
  // complete draw has not landed. That last check is also why a click cannot turn an empty board
  // canvas into an empty-looking thumbnail.
  const paint = useCallback(() => {
    const entry = getThumbSource(id);
    return entry?.ready ? captureThumb(entry.canvas, canvasRef.current) : false;
  }, [id]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      busy.current = false;
      clearTimeout(loadingTimer.current);
    };
  }, []);

  // The first snapshot, only while the drawer is open. A board canvas that was not ready yet is
  // retried gently for a few seconds, then the row gives up and waits for a click or a reopen.
  useEffect(() => {
    if (!open || ready) return undefined;
    const started = Date.now();
    let cancelled = false;
    let timer = 0;
    const attempt = () => {
      if (cancelled) return;
      enqueue(() => {
        if (cancelled) return;
        if (paint()) { setReady(true); return; }
        if (Date.now() - started >= THUMB_WAIT_MS) return;
        timer = setTimeout(attempt, THUMB_RETRY_MS);
      });
    };
    attempt();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, ready, id, paint]);

  // A click asks for the current board canvas. The previous picture stays visible while the copy is
  // made; on failure the row simply keeps what it had.
  const refresh = () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    const started = performance.now();
    enqueue(() => {
      if (!alive.current) return;
      const captured = paint();
      const wait = Math.max(0, THUMB_LOADING_MS - (performance.now() - started));
      loadingTimer.current = setTimeout(() => {
        if (!alive.current) return;
        busy.current = false;
        if (captured) setReady(true);
        setLoading(false);
      }, wait);
    });
  };

  // The placeholder warms up while the first copy is being found, so a row never looks empty while
  // it is still waiting for the board canvas.
  const waiting = loading || (open && !ready);
  const className = `panel-thumb${ready ? " is-ready" : ""}${waiting ? " is-loading" : ""}`;
  return (
    <button
      type="button"
      className={className}
      aria-label={`Update thumbnail for ${name}`}
      aria-busy={loading || undefined}
      onClick={refresh}
    >
      <canvas ref={canvasRef} className="panel-thumb-canvas" aria-hidden="true" />
    </button>
  );
}

// "Last saved 14:32" — with a date when the save was not today. This is the only place the app
// reads the document's `updatedAt`, so the field says whether this browser really has the board.
function savedLabel(at) {
  if (!Number.isFinite(at)) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n) => String(n).padStart(2, "0");
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay ? `Last saved ${time}` : `Last saved ${date.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

// The drawer's own list order: one local toggle (A–Z / Newest / Largest) that reorders only these
// rows. It is deliberately unrelated to the board's persisted arrangement sort — it never reads or
// writes `sortBy`/`saveSort`. An art carries no date field (sanitizeArt keeps only id, name, spot
// and size), so "Newest" is reverse insertion order, exactly as the sorted arrangement defines it
// (arts are added to the end of the list); "Largest" is width × height, biggest first.
const DRAWER_SORTS = ["name", "newest", "size"];
const DRAWER_SORT_LABELS = { name: "A–Z", newest: "Newest", size: "Largest" };
const DRAWER_SORT_ICONS = { name: SortNameIcon, newest: SortNewestIcon, size: SortSizeIcon };
const drawerCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function sortDrawerArts(arts, key) {
  const decorated = arts.map((art, idx) => ({ art, idx }));
  if (key === "newest") decorated.sort((p, q) => q.idx - p.idx);
  else if (key === "size") decorated.sort((p, q) => (q.art.width * q.art.height) - (p.art.width * p.art.height) || p.idx - q.idx);
  else decorated.sort((p, q) => drawerCollator.compare(p.art.name, q.art.name) || p.idx - q.idx);
  return decorated.map(({ art }) => art);
}

// One ruled row per art: a thumbnail, the name, one line of metadata, and the delete button. The
// thumbnail updates itself from the board, so it is a button of its own beside the name
// (never nested): clicking the name selects the art, clicking the picture refreshes it. Memoized:
// the panel re-renders on unrelated board state, and a hundred rows must not follow it. Thumbs
// (canvas + capture timers) mount only after the drawer has been opened once; before that the
// row carries the same-sized placeholder box, so a never-opened drawer costs no canvases.
const PanelRow = memo(function PanelRow({ art, selected, open, mountThumbs, onSelect, onDelete }) {
  return (
    <li className={selected ? "is-selected" : undefined}>
      {mountThumbs ? <PanelThumb id={art._id} name={art.name} open={open} /> : <span className="panel-thumb" aria-hidden="true" />}
      <button className="panel-name" title={art.name} onClick={() => onSelect(art._id)}>
        <span className="panel-main">
          <span className="panel-title">{art.name}</span>
          <span className="panel-meta">{art.width} × {art.height} px</span>
        </span>
      </button>
      <button className="icon-btn danger" aria-label={`Delete ${art.name}`} onClick={() => onDelete(art)}><TrashIcon /></button>
    </li>
  );
});

export default function MyArtsPanel({ open, arts, selectedId, savedAt, undoNote, onUndo, onSelect, onDelete, onDeleteAll, onClose }) {
  const asideRef = useRef(null);
  // Opening moves focus to the drawer's first art row (the panel's main
  // options), falling back to its first button when there are no arts;
  // closing returns focus via BoardPage's returnFocusToTools to the Arts button.
  useEffect(() => {
    if (!open) return undefined;
    const raf = requestAnimationFrame(() => {
      const el = asideRef.current;
      (el?.querySelector(".panel-name:not(:disabled)") ?? el?.querySelector("button:not(:disabled)"))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);
  const saved = savedLabel(savedAt);
  const memory = useMemo(() => boardMemory(arts), [arts]);
  // Once opened, thumbs stay mounted (capture pauses while shut). Adjusted during render — the
  // documented derived-state pattern — rather than synced by an effect after first paint.
  const [hasOpened, setHasOpened] = useState(false);
  if (open && !hasOpened) setHasOpened(true);
  const mountThumbs = hasOpened;
  const [drawerSort, setDrawerSort] = useState("name");
  const shownArts = useMemo(() => sortDrawerArts(arts, drawerSort), [arts, drawerSort]);
  const SortGlyph = DRAWER_SORT_ICONS[drawerSort] ?? SortNameIcon;
  const cycleDrawerSort = () => setDrawerSort((current) => DRAWER_SORTS[(DRAWER_SORTS.indexOf(current) + 1) % DRAWER_SORTS.length]);
  const hasFoot = undoNote || arts.length > 0 || saved || memory;
  return (
    <aside ref={asideRef} className={open ? "panel open" : "panel"} aria-hidden={!open} inert={!open} aria-label="My arts">
      <div className="panel-head">
        <h2>My arts<span>{arts.length}</span></h2>
        <button className="icon-btn" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </div>
      {arts.length > 0 && (
        <div className="panel-sortrow">
          <button
            type="button"
            className="drawer-sort"
            data-testid="drawer-sort"
            aria-label={`Sort my arts: ${DRAWER_SORT_LABELS[drawerSort]}. Activate to change the order.`}
            title="Sort my arts"
            onClick={cycleDrawerSort}
          >
            <SortGlyph /><span>{DRAWER_SORT_LABELS[drawerSort]}</span>
          </button>
        </div>
      )}
      {arts.length === 0 ? (
        <div className="panel-empty" aria-hidden="true"><LayersIcon /></div>
      ) : (
        <ul className="panel-list">
          {shownArts.map((a) => (
            <PanelRow key={a._id} art={a} selected={a._id === selectedId} open={open}
              mountThumbs={mountThumbs} onSelect={onSelect} onDelete={onDelete} />
          ))}
        </ul>
      )}
      {hasFoot && (
        <div className="panel-foot">
          {undoNote && (
            <button className="panel-undo" onClick={onUndo}>
              <UndoIcon /><span>{undoNote}</span>
            </button>
          )}
          <MemoryMeter memory={memory} />
          {arts.length > 0 && (
            <button className="panel-clear" onClick={onDeleteAll}>
              <TrashIcon /><span>Delete all arts</span>
            </button>
          )}
          {saved && <p className="panel-saved" title={new Date(savedAt).toLocaleString()}>{saved}</p>}
        </div>
      )}
    </aside>
  );
}

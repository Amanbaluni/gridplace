import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownAZ, Clock, Layers, Ruler, Trash2, Undo2, X } from "lucide-react";
import { enqueue } from "../utils/workQueue.js";
import { getThumbSource } from "../utils/thumbSource.js";
import { captureThumb } from "../utils/thumbCapture.js";
import { boardMemory } from "../board/model/memory.js";
import MemoryMeter from "./MemoryMeter.jsx";
import { Button } from "./ui/button.jsx";
import { cn } from "../lib/utils.js";

const THUMB_RETRY_MS = 400;    // how often to look again while the art is still painting
const THUMB_WAIT_MS = 16000;   // ...and when to stop and leave the placeholder instead
const THUMB_LOADING_MS = 180;  // a click's loading state: visible, but never a flicker

const THUMB_GRID =
  "bg-[repeating-linear-gradient(0deg,color-mix(in_srgb,var(--ink)_8%,transparent)_0_1px,transparent_1px_6px),repeating-linear-gradient(90deg,color-mix(in_srgb,var(--ink)_8%,transparent)_0_1px,transparent_1px_6px)]";
const THUMB_GRID_WARM =
  "bg-[repeating-linear-gradient(0deg,color-mix(in_srgb,var(--accent)_30%,transparent)_0_1px,transparent_1px_6px),repeating-linear-gradient(90deg,color-mix(in_srgb,var(--accent)_30%,transparent)_0_1px,transparent_1px_6px)]";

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
  return (
    <button
      type="button"
      data-testid="panel-thumb"
      className={cn(
        "relative block size-11 shrink-0 touch-manipulation overflow-hidden rounded-none border-0 bg-surface-2 p-0 sm:size-9",
        ready ? "bg-none" : waiting ? THUMB_GRID_WARM : THUMB_GRID,
      )}
      aria-label={`Update thumbnail for ${name}`}
      aria-busy={loading || undefined}
      onClick={refresh}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={cn(
          "block h-full w-full transition-opacity duration-150",
          loading ? "opacity-50" : ready ? "opacity-100" : "opacity-0",
        )}
      />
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
const DRAWER_SORT_ICONS = { name: ArrowDownAZ, newest: Clock, size: Ruler };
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
    <li className={cn(
      "flex min-h-[52px] items-center gap-2.5 border-b border-line/65 py-1.5 pr-2 pl-3",
      selected ? "bg-accent-soft" : "hover:bg-surface-2",
    )}>
      {mountThumbs ? <PanelThumb id={art._id} name={art.name} open={open} /> : <span className={cn("block size-11 shrink-0 bg-surface-2 sm:size-9", THUMB_GRID)} aria-hidden="true" />}
      <button
        type="button"
        data-testid="art-row-name"
        className="flex min-h-10 min-w-0 flex-1 items-center border-0 bg-transparent p-0 text-left"
        title={art.name}
        onClick={() => onSelect(art._id)}
      >
        <span className="grid min-w-0 gap-px">
          <span className="truncate text-xs font-semibold text-ink">{art.name}</span>
          <span className="text-[10px] text-faint tabular-nums">{art.width} × {art.height} px</span>
        </span>
      </button>
      <Button
        type="button" variant="ghost" size="icon-lg"
        className="size-11 shrink-0 text-danger-on-soft hover:bg-danger-soft hover:text-danger-on-soft sm:size-9"
        aria-label={`Delete ${art.name}`} onClick={() => onDelete(art)}
      >
        <Trash2 className="size-4" />
      </Button>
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
    const el = asideRef.current;
    const target = el?.querySelector('[data-testid="art-row-name"]:not(:disabled)') ?? el?.querySelector("button:not(:disabled)");
    if (!target) return undefined;
    // At the slide-in's first frame the sheet is still translated offscreen
    // and Chromium/WebKit silently refuse the focus. Focus on transitionend
    // (deterministic, load-independent), with a fallback timer in case the
    // transition never runs (reduced motion / no-op).
    let timer = 0;
    const tryFocus = () => {
      target.focus({ preventScroll: true });
      if (document.activeElement === target) {
        el?.removeEventListener("transitionend", onEnd);
        clearTimeout(timer);
      }
    };
    const onEnd = (e) => { if (e.propertyName === "transform") tryFocus(); };
    target.focus({ preventScroll: true });
    if (document.activeElement !== target) {
      el?.addEventListener("transitionend", onEnd);
      timer = window.setTimeout(tryFocus, 350);
    }
    return () => {
      el?.removeEventListener("transitionend", onEnd);
      clearTimeout(timer);
    };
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
  const SortGlyph = DRAWER_SORT_ICONS[drawerSort] ?? ArrowDownAZ;
  const cycleDrawerSort = () => setDrawerSort((current) => DRAWER_SORTS[(DRAWER_SORTS.indexOf(current) + 1) % DRAWER_SORTS.length]);
  const hasFoot = undoNote || arts.length > 0 || saved || memory;
  return (
    <aside
      ref={asideRef}
      aria-hidden={!open}
      inert={!open}
      aria-label="My arts"
      data-testid="my-arts-panel"
      className={cn(
        "crt-sheet fixed top-2.5 right-2.5 bottom-2.5 z-[60] flex w-[min(330px,calc(100vw-20px))] flex-col overflow-hidden rounded-card border border-line bg-surface text-ink shadow-panel transition-[transform,opacity,visibility] duration-200",
        "max-sm:top-[calc(64px+env(safe-area-inset-top))] max-sm:right-1.5 max-sm:left-1.5 max-sm:bottom-auto max-sm:max-h-[calc(100dvh-var(--kb-inset,0px)-84px)] max-sm:w-auto max-sm:rounded-sheet",
        open ? "visible translate-x-0 opacity-100" : "invisible translate-x-[calc(100%+20px)] opacity-0",
      )}
    >
      <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-line pr-2 pl-3.5">
        <h2 className="m-0 inline-flex items-center gap-1.5 text-sm font-bold">
          My arts
          <span className="rounded-chip bg-accent-soft px-1.5 py-px text-[10px] font-bold text-accent-on-soft tabular-nums">{arts.length}</span>
        </h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>
      {arts.length > 0 && (
        <div className="flex shrink-0 items-center border-b border-line bg-surface-2 px-3 py-2">
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-ctl border border-line-strong bg-surface px-3 text-xs font-bold text-ink transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent-on-soft-hi sm:min-h-8"
            data-testid="drawer-sort"
            aria-label={`Sort my arts: ${DRAWER_SORT_LABELS[drawerSort]}. Activate to change the order.`}
            title="Sort my arts"
            onClick={cycleDrawerSort}
          >
            <SortGlyph className="size-4" /><span>{DRAWER_SORT_LABELS[drawerSort]}</span>
          </button>
        </div>
      )}
      {arts.length === 0 ? (
        <div className="grid flex-1 place-items-center text-faint" aria-hidden="true"><Layers className="size-9" /></div>
      ) : (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 [scrollbar-gutter:stable]">
          {shownArts.map((a) => (
            <PanelRow key={a._id} art={a} selected={a._id === selectedId} open={open}
              mountThumbs={mountThumbs} onSelect={onSelect} onDelete={onDelete} />
          ))}
        </ul>
      )}
      {hasFoot && (
        <div className="grid shrink-0 gap-1.5 border-t border-line px-3 pt-2.5 pb-3">
          {undoNote && (
            <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-ctl border border-line bg-surface-2 px-2.5 text-left text-[12px] font-semibold text-accent-on-soft-hi transition-colors hover:border-line-strong hover:bg-surface-3 sm:min-h-8" onClick={onUndo}>
              <Undo2 className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate opacity-80 line-through">{undoNote}</span>
            </button>
          )}
          <MemoryMeter memory={memory} />
          {arts.length > 0 && (
            <button type="button" className="flex min-h-11 w-full items-center justify-center gap-2 rounded-ctl border-0 bg-transparent text-[12px] font-semibold text-danger-on-soft transition-colors hover:bg-danger-soft sm:min-h-8" onClick={onDeleteAll}>
              <Trash2 className="size-4" /><span>Delete all arts</span>
            </button>
          )}
          {saved && <p className="m-0 pt-0.5 text-center text-[10px] text-faint tabular-nums" title={new Date(savedAt).toLocaleString()}>{saved}</p>}
        </div>
      )}
    </aside>
  );
}

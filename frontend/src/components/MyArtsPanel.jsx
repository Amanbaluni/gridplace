import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownAZ, Clock, Layers, Plus, Ruler, Trash2 } from "lucide-react";
import { enqueue } from "../utils/workQueue.js";
import { getThumbSource } from "../utils/thumbSource.js";
import { captureThumb } from "../utils/thumbCapture.js";

import { Button } from "./ui/button.jsx";
import { ModalBackdrop, ModalCard, ModalClose, ModalScroll } from "./ui/modal.jsx";
import { useDialog } from "../hooks/useBackLayer.js";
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
        "relative block size-11 shrink-0 touch-manipulation overflow-hidden rounded-[10px] border-0 bg-surface-2 p-0",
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

// One row per art (prototype dialog rows): a 40px thumbnail, name + dimensions, an
// accent progress bar + % when the art has a checked summary, and a trash button that
// fades in on hover/focus (always visible on touch widths). The thumbnail updates itself
// from the board, so it is a button of its own beside the name (never nested): clicking
// the name selects the art, clicking the picture refreshes it.
const PanelRow = memo(function PanelRow({ art, selected, summary, onSelect, onDelete }) {
  const pct = summary ? Math.round(summary.percent ?? (summary.targetPixels ? (summary.completed / summary.targetPixels) * 100 : 0)) : null;
  return (
    <li className={cn(
      "art-row group flex min-h-[52px] items-center gap-3 rounded-[12px] px-2.5 py-2 transition-[background-color,transform] duration-150 hover:translate-x-[2px]",
      selected ? "bg-accent-soft" : "hover:bg-surface-2",
    )}>
      <PanelThumb id={art._id} name={art.name} open />
      <button
        type="button"
        data-testid="art-row-name"
        className="flex min-h-10 min-w-0 flex-1 items-center border-0 bg-transparent p-0 text-left"
        title={art.name}
        onClick={() => onSelect(art._id)}
      >
        <span className="grid min-w-0 gap-px">
          <span className="truncate text-[13.5px] font-semibold text-ink">{art.name}</span>
          <span className="font-mono text-[11px] text-muted tabular-nums">{art.width} × {art.height} px</span>
        </span>
      </button>
      {pct !== null && (
        <span className="row-progress hidden shrink-0 items-center gap-2 sm:flex" aria-hidden="true">
          <span className="bar block h-[5px] w-[112px] overflow-hidden rounded-full bg-surface-3">
            <span
              className="block h-full rounded-full bg-accent"
              ref={(el) => { el?.style.setProperty("width", `${Math.min(100, Math.max(0, pct))}%`); }}
            />
          </span>
          <span className="font-mono text-[11px] text-ink-2 tabular-nums">{pct}%</span>
        </span>
      )}
      <Button
        type="button" variant="ghost" size="icon-sm"
        className="row-del shrink-0 text-muted transition hover:bg-danger-soft hover:text-danger-on-soft sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        aria-label={`Delete ${art.name}`} onClick={() => onDelete(art)}
      >
        <Trash2 className="size-4" />
      </Button>
    </li>
  );
});

export default function MyArtsPanel(props) {
  if (!props.open) return null;
  return <MyArtsDialog {...props} />;
}

// My arts as a dialog (prototype): centred card, pinned head/foot, list scrolls.
// Picking an art closes the dialog and zooms to it (BoardPage owns that pair);
// Esc/Back/close returns focus via useDialog + BoardPage's arts-button rule.
function MyArtsDialog({ arts, selectedId, savedAt, onSelect, onDelete, onDeleteAll, onClose, summaryForArt, onAdd }) {
  const dialogRef = useDialog(onClose);
  const saved = savedLabel(savedAt);
  const [drawerSort, setDrawerSort] = useState("name");
  const shownArts = useMemo(() => sortDrawerArts(arts, drawerSort), [arts, drawerSort]);
  const SortGlyph = DRAWER_SORT_ICONS[drawerSort] ?? ArrowDownAZ;
  const cycleDrawerSort = () => setDrawerSort((current) => DRAWER_SORTS[(DRAWER_SORTS.indexOf(current) + 1) % DRAWER_SORTS.length]);
  const hasFoot = arts.length > 0 || saved;
  return (
    <ModalBackdrop onClose={onClose}>
      <ModalCard
        dialogRef={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="My arts"
        data-testid="my-arts-panel"
        className="w-[min(100%,560px)]"
      >
        <div className="flex items-start justify-between gap-3 pr-11">
          <h2 className="m-0 inline-flex items-center gap-2 text-[18px] leading-[1.2] font-[650] tracking-[-0.018em]">
            My arts
            <span className="rounded-chip bg-accent-soft px-1.5 py-px font-mono text-[10px] font-bold text-accent-on-soft tabular-nums">{arts.length}</span>
          </h2>
          {arts.length > 0 && (
            <button
              type="button"
              className="-mt-[7px] inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-ctl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-xs transition-colors hover:border-line-strong hover:bg-surface-2"
              data-testid="drawer-sort"
              aria-label={`Sort my arts: ${DRAWER_SORT_LABELS[drawerSort]}. Activate to change the order.`}
              title="Sort my arts"
              onClick={cycleDrawerSort}
            >
              <SortGlyph className="size-4" /><span>{DRAWER_SORT_LABELS[drawerSort]}</span>
            </button>
          )}
        </div>
        <ModalClose onClose={onClose} />

        {arts.length === 0 ? (
          <div className="grid flex-1 place-items-center justify-items-center gap-2.5 py-10 text-center">
            <Layers className="size-9 text-muted" aria-hidden="true" />
            <p className="m-0 text-sm font-semibold text-ink">No arts yet</p>
            <p className="m-0 max-w-64 text-xs leading-relaxed text-muted">Add a .wplace file from the board to pin your first art here.</p>
            {onAdd && (
              <Button type="button" variant="default" className="mt-1" onClick={onAdd}>
                <Plus data-icon="inline-start" /> Add art
              </Button>
            )}
          </div>
        ) : (
          <ModalScroll>
            <ul className="m-0 list-none p-0">
              {shownArts.map((a) => (
                <PanelRow key={a._id} art={a} selected={a._id === selectedId}
                  summary={summaryForArt?.(a) ?? null}
                  onSelect={onSelect} onDelete={onDelete} />
              ))}
            </ul>
          </ModalScroll>
        )}

        {hasFoot && (
          <div className="mt-4 flex shrink-0 items-center justify-between gap-3 border-t border-line pt-3">
            {arts.length > 0 ? (
              <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-ctl border-0 bg-transparent px-2.5 text-[12px] font-semibold text-danger-on-soft transition-colors hover:bg-danger-soft sm:min-h-8" onClick={onDeleteAll}>
                <Trash2 className="size-4" /><span>Delete all arts</span>
              </button>
            ) : <span />}
            {saved && <p className="m-0 text-[10px] text-muted tabular-nums" title={new Date(savedAt).toLocaleString()}>{saved}</p>}
          </div>
        )}
      </ModalCard>
    </ModalBackdrop>
  );
}

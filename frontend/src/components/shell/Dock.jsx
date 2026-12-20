import { useRef } from "react";
import { ArrowDownAZ, Clock, Dices, Expand, LayoutGrid, ListOrdered, Move, Ruler, Sparkles } from "lucide-react";
import { Button } from "../ui/button.jsx";
import { cn } from "../../lib/utils.js";

// Floating arrangement dock (plan §4.1, §4.4.2 APG radiogroup with roving
// tabindex): four arrangements + the active one's context strip. Arrow keys
// move selection (radio-group pattern); keys 1-4 / M remain in BoardPage.
// Display order here; digits follow MODE_IDS (grid=1, sorted=2, collage=3, free=4).
const MODES = [
  { id: "free", label: "Free", Icon: Move, key: "4" },
  { id: "grid", label: "Grid", Icon: LayoutGrid, key: "1" },
  { id: "sorted", label: "Sorted", Icon: ListOrdered, key: "2" },
  { id: "collage", label: "Collage", Icon: Dices, key: "3" },
];
const SORTS = [
  { id: "name", label: "A–Z", full: "A to Z", Icon: ArrowDownAZ },
  { id: "newest", label: "Newest", full: "newest first", Icon: Clock },
  { id: "size", label: "Largest", full: "largest first", Icon: Ruler },
];

export default function Dock({
  mode, onChooseMode, sortBy, onChooseSort, refitLost, fitPercent, seed,
  tidyDisabled, onTidy, onReshuffle, onToolsClick,
}) {
  const modeRefs = useRef([]);
  const modeIndex = Math.max(0, MODES.findIndex((m) => m.id === mode));

  const focusMode = (idx) => {
    const next = MODES[(idx + MODES.length) % MODES.length];
    onChooseMode(next.id);
    modeRefs.current[(idx + MODES.length) % MODES.length]?.focus({ preventScroll: true });
  };
  const onModeKeyDown = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); focusMode(modeIndex + 1); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); focusMode(modeIndex - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusMode(0); }
    else if (e.key === "End") { e.preventDefault(); focusMode(MODES.length - 1); }
  };

  return (
    <nav
      data-testid="dock"
      aria-label="Board tools"
      onClick={onToolsClick}
      className="crt-sheet fixed bottom-[calc(12px+env(safe-area-inset-bottom))] left-1/2 z-40 w-[min(94vw,430px)] -translate-x-1/2 rounded-card border border-line bg-surface p-2 text-ink shadow-panel max-md:bottom-[calc(76px+env(safe-area-inset-bottom))]"
    >
      <div role="radiogroup" aria-label="Arrangement" className="grid grid-cols-4 gap-1.5" onKeyDown={onModeKeyDown}>
        {MODES.map((m, i) => {
          const Icon = m.Icon;
          const selected = m.id === mode;
          return (
            <button
              key={m.id}
              ref={(el) => { modeRefs.current[i] = el; }}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`mode-${m.id}`}
              aria-keyshortcuts={m.key}
              tabIndex={selected ? 0 : -1}
              aria-label={`Arrangement: ${m.label}`}
              onClick={() => onChooseMode(m.id)}
              className={cn(
                "flex min-h-11 items-center justify-center gap-1.5 rounded-ctl border px-2 text-[13px] font-semibold whitespace-nowrap transition-colors",
                selected
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-line bg-surface-2 text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              <Icon className="size-[18px] shrink-0" />
              <span className="hidden min-[420px]:inline">{m.label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-1.5 flex min-h-11 items-center gap-2 rounded-ctl bg-surface-2 px-2">
        {mode === "free" && (
          <Button
            type="button" variant="outline" size="sm" className="min-h-11 flex-1" data-testid="setting-btn"
            aria-label={refitLost ? `Fit to this screen: the layout fills ${fitPercent}% now. Pack every art tightly` : "Tidy up: pack every art tightly"}
            aria-keyshortcuts="t" title="Tidy · T"
            disabled={tidyDisabled} onClick={onTidy}
          >
            {refitLost ? <Expand data-icon="inline-start" /> : <Sparkles data-icon="inline-start" />}
            {refitLost ? "Fit to screen" : "Tidy layout"}
          </Button>
        )}
        {mode === "grid" && (
          <span className="flex-1 text-center text-xs font-medium text-muted" title="Grid has no setting">Grid arranges automatically — no setting</span>
        )}
        {mode === "sorted" && (
          <div role="group" aria-label="Sort order" className="flex flex-1 gap-1">
            {SORTS.map((o) => {
              const Icon = o.Icon;
              const selected = o.id === sortBy;
              return (
                <button
                  key={o.id}
                  type="button"
                  data-testid={`sort-${o.id}`}
                  aria-pressed={selected}
                  aria-label={`Sort ${o.full}`}
                  onClick={() => onChooseSort(o.id)}
                  className={cn(
                    "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-ctl px-2 text-xs font-semibold whitespace-nowrap",
                    selected ? "bg-accent text-accent-ink" : "text-muted hover:bg-surface-3 hover:text-ink",
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  {o.label}
                </button>
              );
            })}
          </div>
        )}
        {mode === "collage" && (
          <>
            <Button
              type="button" variant="outline" size="sm" className="min-h-11 flex-1" data-testid="reshuffle-btn"
              aria-label={`New collage seed ${seed}. Reshuffle the collage`} onClick={onReshuffle}
            >
              <Dices data-icon="inline-start" />
              Reshuffle collage
            </Button>
            <span data-testid="seed-label" className="shrink-0 font-mono text-xs text-muted tabular-nums" aria-live="polite">seed {seed}</span>
          </>
        )}
      </div>
    </nav>
  );
}

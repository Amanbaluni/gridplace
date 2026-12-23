import { useRef } from "react";
import { ArrowDownAZ, Clock, Dices, Expand, LayoutGrid, Maximize2, Minimize2, Move, Plus, Ruler, Sparkles, Undo2 } from "lucide-react";
import { Button } from "../ui/button.jsx";

// Board toolbar (prototype row above the canvas): arrangement radiogroup with
// the active mode's context strip on the left, the single status slot in the
// centre, Undo / Expand / Add art on the right. Replaces the old floating
// Dock; `P` still toggles it (BoardPage owns visibility). APG radio pattern
// with roving tabindex; keys 1-3 (Free/Grid/Collage, prototype order) and M
// remain in BoardPage. Grid's context strip is the sort radiogroup.
const MODES = [
  { id: "free", label: "Free", Icon: Move, key: "1" },
  { id: "grid", label: "Grid", Icon: LayoutGrid, key: "2" },
  { id: "collage", label: "Collage", Icon: Dices, key: "3" },
];
const SORTS = [
  { id: "name", label: "A–Z", full: "A to Z", Icon: ArrowDownAZ },
  { id: "newest", label: "Newest", full: "newest first", Icon: Clock },
  { id: "size", label: "Largest", full: "largest first", Icon: Ruler },
];

export default function BoardToolbar({
  mode, onChooseMode, sortBy, onChooseSort, refitLost, fitPercent, seed,
  tidyDisabled, onTidy, onReshuffle, onToolsClick,
  undoStep, undoHidden, onUndo, windowFocusActive, onToggleWindowFocus,
  onAdd,
}) {
  const modeRefs = useRef([]);
  const sortRefs = useRef([]);
  const modeIndex = Math.max(0, MODES.findIndex((m) => m.id === mode));
  const sortIndex = Math.max(0, SORTS.findIndex((o) => o.id === sortBy));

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
  const focusSort = (idx) => {
    const next = SORTS[(idx + SORTS.length) % SORTS.length];
    onChooseSort(next.id);
    sortRefs.current[(idx + SORTS.length) % SORTS.length]?.focus({ preventScroll: true });
  };
  const onSortKeyDown = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); focusSort(sortIndex + 1); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); focusSort(sortIndex - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusSort(0); }
    else if (e.key === "End") { e.preventDefault(); focusSort(SORTS.length - 1); }
  };

  const undoAria = undoStep ? `Undo ${undoStep.label}${undoHidden ? " (free layout)" : ""}` : "Undo";

  return (
    <nav
      data-testid="dock"
      aria-label="Board tools"
      onClick={onToolsClick}
      className="shell-toolbar"
    >
      <div className="toolbar-left">
        <div className="shell-seg" role="radiogroup" aria-label="Arrangement" id="arrangementSeg" onKeyDown={onModeKeyDown}>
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
                title={`${m.label} · ${m.key}`}
                onClick={() => onChooseMode(m.id)}
              >
                <Icon className="ic" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
        <span className="shell-divider" aria-hidden="true" />
        <div className="tool-context" role="group" aria-label="Layout options">
          {mode === "free" && (
            <div className="context-pane" data-context="Free">
              <button
                type="button"
                className="context-action"
                data-testid="setting-btn"
                aria-label={refitLost ? `Fit to this screen: the layout fills ${fitPercent}% now. Pack every art tightly` : "Tidy up: pack every art tightly"}
                aria-keyshortcuts="t" title="Tidy · T"
                disabled={tidyDisabled} onClick={onTidy}
              >
                {refitLost ? <Expand className="ic" /> : <Sparkles className="ic" />}
                {refitLost ? "Fit to screen" : "Tidy layout"}
              </button>
            </div>
          )}
          {mode === "grid" && (
            <div className="context-pane" data-context="Grid">
              <div className="shell-seg context-seg" role="radiogroup" aria-label="Grid sort order" id="sortSeg" onKeyDown={onSortKeyDown}>
                {SORTS.map((o, i) => {
                  const Icon = o.Icon;
                  const selected = o.id === sortBy;
                  return (
                    <button
                      key={o.id}
                      ref={(el) => { sortRefs.current[i] = el; }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`sort-${o.id}`}
                      tabIndex={selected ? 0 : -1}
                      aria-label={`Sort ${o.full}`}
                      title={`Sort ${o.full}`}
                      onClick={() => onChooseSort(o.id)}
                    >
                      <Icon className="ic" />
                      <span>{o.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {mode === "collage" && (
            <div className="context-pane" data-context="Collage">
              <button
                type="button"
                className="context-action"
                data-testid="reshuffle-btn"
                aria-label={`New collage seed ${seed}. Reshuffle the collage`}
                title="Reshuffle collage"
                onClick={onReshuffle}
              >
                <Dices className="ic" />Reshuffle
              </button>
              <span data-testid="seed-label" className="seed-label" aria-live="polite">seed {seed}</span>
            </div>
          )}
        </div>
      </div>

      <div className="toolbar-right">
        <Button
          type="button" variant="ghost" size="icon-lg" className="size-[35px]" data-testid="undo-btn"
          aria-label={undoAria} aria-keyshortcuts="Control+Z" title="Undo · Ctrl+Z" disabled={!undoStep} onClick={onUndo}
        >
          <Undo2 />
          {undoHidden && <span className="size-1.5 rounded-full bg-accent-hi" aria-hidden="true" />}
        </Button>
        <Button
          type="button" variant="ghost" size="icon-lg" className="size-[35px]"
          aria-label={windowFocusActive ? "Exit expanded board" : "Expand board to window"}
          aria-pressed={windowFocusActive}
          aria-keyshortcuts="f"
          title="Expand board to window · F"
          onClick={onToggleWindowFocus}
        >
          {windowFocusActive ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button type="button" variant="primary" size="lg" className="h-[35px] px-[13px] text-[12.5px] font-semibold" data-testid="add-btn" onClick={onAdd} aria-label="Add art" aria-keyshortcuts="n" title="Add art · N">
          <Plus data-icon="inline-start" />
          <span className="toolbar-add-label hidden sm:inline">Add art</span>
        </Button>
      </div>
    </nav>
  );
}

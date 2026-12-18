// The tools panel: one 340x340 overlay above the handle (Sample A), opened and closed by
// clicking the handle. Three bands: create (Add / Arts / Files), layout (the four
// arrangements with the selected one's own setting strip joined beneath it), and history
// (Undo / Compare). Click only — nothing here folds away on hover, blur or a dialog opening;
// BoardPage closes it on the handle, Esc/Back, a board press, or the keyboard moving away.
// Below full size the whole panel scales as one unit to fit the window (see usePanelFit);
// the design box itself never changes.
import { useRef } from "react";
import { FitIcon, FolderIcon, LayersIcon, PlusIcon, SeedIcon, TidyIcon, UndoIcon } from "./Icons.jsx";
import { usePanelFit } from "../hooks/usePanelFit.js";

// Display order in the panel (free/grid in column 1, sorted/collage in column 2, which is
// what the connector's left: 25% / 75% positions follow). MODE_IDS stays the keyboard order.
const PANEL_ORDER = ["free", "grid", "sorted", "collage"];

export default function HandleTray({
  shown,
  artsCount,
  isPanelOpen,
  modes,
  mode,
  refitLost,
  fitPercent,
  seed,
  tidyDisabled,
  comparing,
  undoStep,
  undoHidden,
  artsBtnRef,
  sortBy,
  sortOptions,
  onAdd,
  onToggleArts,
  onChooseMode,
  onChooseSort,
  onTidy,
  onReshuffle,
  onCompare,
  onFiles,
  onUndo,
  onToolsClick,
}) {
  const orderedModes = PANEL_ORDER.map((id) => modes.find((m) => m.id === id)).filter(Boolean);
  const TidyOrFitIcon = refitLost ? FitIcon : TidyIcon;
  const tidyAria = refitLost
    ? `Fit to this screen: the layout fills ${fitPercent}% now. Pack every art tightly`
    : "Tidy up: pack every art tightly";
  const undoAria = undoStep ? `Undo ${undoStep.label}${undoHidden ? " (free layout)" : ""}` : "Undo";

  const fitRef = useRef(null);
  usePanelFit(fitRef);

  return (
    <div ref={fitRef} className={`tools-wrap tools-fit${shown ? " is-shown" : ""}`} inert={!shown} aria-hidden={!shown}>
      <nav className="tools-panel" id="tools-panel" data-testid="tools-panel" data-arr={mode}
           aria-label="Board tools" onClick={onToolsClick}>

        {/* band 1 — one filled tile only */}
        <div className="tp-top">
          <button type="button" className="tp-cell tp-add" data-testid="add-btn" data-tip="Add art · N"
                  aria-label="Add art" onClick={onAdd}><PlusIcon /><span>Add</span></button>
          <button type="button" className="tp-cell" data-testid="arts-btn" ref={artsBtnRef} data-tip="My arts · L"
                  aria-label={`My arts, ${artsCount} ${artsCount === 1 ? "art" : "arts"}`}
                  aria-expanded={isPanelOpen} onClick={onToggleArts}>
            <LayersIcon /><span>Arts</span>
            {artsCount > 0 && <span className="tp-count" aria-hidden="true">{artsCount}</span>}
          </button>
          <button type="button" className="tp-cell" data-testid="files-btn" data-tip="Files · export or import"
                  aria-label="Export or import board" onClick={onFiles}><FolderIcon /><span>Files</span></button>
        </div>

        {/* band 2 — the arrangement and its own setting are one frame */}
        <div className="tp-group" role="group" aria-label="Layout">
          <div className="tp-quartet">
            {orderedModes.map((m) => {
              const ModeIcon = m.Icon;
              return (
                <button key={m.id} type="button" className="tp-mode" data-testid={`mode-${m.id}`}
                        aria-pressed={m.id === mode} aria-label={`Arrangement: ${m.label}`}
                        onClick={() => onChooseMode(m.id)}>
                  <ModeIcon /><span>{m.label}</span>
                </button>
              );
            })}
            <span className="tp-link" aria-hidden="true" />
          </div>

          <div className="tp-strip" data-for="free">
            <button type="button" className="tp-act" data-testid="setting-btn"
                    aria-label={tidyAria} disabled={tidyDisabled} onClick={onTidy}>
              <TidyOrFitIcon /><span>{refitLost ? "Fit" : "Tidy"}</span>
            </button>
          </div>

          <div className="tp-strip" data-for="grid">
            <span className="tp-none" title="Grid has no setting">— none</span>
          </div>

          <div className="tp-strip" data-for="sorted" role="group" aria-label="Sort order">
            <div className="tp-seg">
              {sortOptions.map((o) => {
                const SortIcon = o.Icon;
                return (
                  <button key={o.id} type="button" data-testid={`sort-${o.id}`}
                          aria-pressed={sortBy === o.id} aria-label={`Sort ${o.full}`}
                          onClick={() => onChooseSort(o.id)}>
                    <SortIcon /><span>{o.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="tp-strip" data-for="collage">
            <button type="button" className="tp-act" data-testid="reshuffle-btn"
                    aria-label={`New collage seed ${seed}. Reshuffle the collage`} onClick={onReshuffle}>
              <SeedIcon /><span>Reshuffle</span>
            </button>
            <span className="tp-seed" aria-live="polite">seed {seed}</span>
          </div>
        </div>

        {/* band 3 — history and change visibility */}
        <div className="tp-foot">
          <button type="button" className="tp-undo" data-testid="undo-btn"
                  aria-label={undoAria} disabled={!undoStep} onClick={onUndo}>
            <UndoIcon /><span>Undo</span>{undoHidden && <span className="tp-hint" />}
          </button>
          <button type="button" className="tp-compare" data-testid="compare-btn" aria-pressed={comparing}
                  aria-label="Compare recent changes" data-tip="Compare · C" onClick={onCompare}>
            <i aria-hidden="true" /><span>Compare</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

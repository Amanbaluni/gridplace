import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import Board from "../components/Board.jsx";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
import Toast from "../components/Toast.jsx";
import UploadModal from "../components/UploadModal.jsx";
import DataModal from "../components/DataModal.jsx";
import { keepAlive, loadMode, saveMode, loadSort, saveSort } from "../services/boardStorage.js";
import { MODE_IDS, SORT_KEYS } from "../utils/arrangements.js";
import { CollageIcon, DiffIcon, FreeIcon, GridIcon, LayersIcon, PlusIcon, SortedIcon, SwapIcon, TidyIcon, UndoIcon } from "../components/Icons.jsx";
import "../styles/board.css";

// the arrangements, in the order the dock button cycles through them (keys 1-4 jump straight to one)
const MODE_INFO = {
  grid: { label: "Grid", Icon: GridIcon },
  sorted: { label: "Sorted", Icon: SortedIcon },
  collage: { label: "Collage", Icon: CollageIcon },
  free: { label: "Free", Icon: FreeIcon },
};

const SORT_LABELS = { name: "A–Z", newest: "Newest", size: "Largest" };

const HIGHLIGHT_MS = 1100;   // how long the yellow outline of a picked art stays before it fades
const UNDO_NOTE_MS = 6000;   // how long "deleted · undo" stays in the list
const TOAST_MS = 3500;       // how long a message ("Undid: …") stays at the top

export default function BoardPage() {
  const viewportRatio = useViewportRatio();
  const { arts, tree, addArts, removeArt, updateLayout, tidy, undo, undoStep, exportBoard, importBoard } = useBoard(viewportRatio);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [isDockOpen, setIsDockOpen] = useState(false);   // only matters on touch screens; a mouse uses hover
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  const [highlightedArtId, setHighlightedArtId] = useState(null);
  const [undoNote, setUndoNote] = useState(null);        // the name of the art just deleted, while it can still be brought back
  const [toast, setToast] = useState(null);              // { n, text, action? }: what the last undo did
  const [mode, setMode] = useState(loadMode);
  const [sortBy, setSortBy] = useState(loadSort);
  const [seed, setSeed] = useState(1);      // which random collage
  const [focus, setFocus] = useState(null);  // asks the board to zoom to an art: { id, n }

  // keeps the one-week storage deadline moving for as long as the page stays open
  useEffect(() => keepAlive(), []);

  // the Back button of a phone or browser folds away what is open, newest first (the zoomed-in view is
  // another layer, see Board.jsx), instead of leaving the page
  useBackLayer(isDockOpen, () => setIsDockOpen(false));
  useBackLayer(isPanelOpen, () => setIsPanelOpen(false));

  const highlightTimer = useRef(0);
  const undoTimer = useRef(0);
  const toastTimer = useRef(0);
  useEffect(() => () => { clearTimeout(highlightTimer.current); clearTimeout(undoTimer.current); clearTimeout(toastTimer.current); }, []);

  const closeToast = useCallback(() => { clearTimeout(toastTimer.current); setToast(null); }, []);
  const showToast = (text, action) => {
    setToast((t) => ({ n: (t?.n ?? 0) + 1, text, action }));
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  };
  const openUpload = useCallback(() => setIsUploadOpen(true), []);   // steady, so the board isn't redrawn for it

  // Only the latest selection may switch the highlight off, so an older timer can't cut it short.
  const selectArt = useCallback((id) => {
    setHighlightedArtId(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedArtId(null), HIGHLIGHT_MS);
  }, []);

  // picking an art in the list also takes you to it
  function pickFromList(id) {
    selectArt(id);
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  }

  // pick an arrangement; every visit to the collage is a fresh shuffle
  function chooseMode(next) {
    if (next === mode) return;
    if (next === "collage") setSeed((s) => s + 1);
    setMode(next);
    saveMode(next);
  }
  const modeIndex = Math.max(0, MODE_IDS.indexOf(mode));
  const nextMode = MODE_IDS[(modeIndex + 1) % MODE_IDS.length];
  const { Icon: ModeIcon, label: modeLabel } = MODE_INFO[mode];

  // A touch folds the dock away after a tool is used (the arrangement button stays so it can be tapped
  // again). A mouse click hands the keyboard back to the board, so the arrow keys keep selecting arts
  // instead of stepping through the dock's buttons.
  function onDockClick(e) {
    const button = e.target.closest("button");
    if (!button) return;
    if (!button.hasAttribute("data-keep-open")) setIsDockOpen(false);
    if (e.detail > 0) button.blur();
  }

  // the sorted gallery's order chip: cycles name / newest / size
  function cycleSort(e) {
    const next = SORT_KEYS[(SORT_KEYS.indexOf(sortBy) + 1) % SORT_KEYS.length];
    setSortBy(next);
    saveSort(next);
    if (e.detail > 0) e.currentTarget.blur();
  }
  // the free arrangement's chip: packs every art tightly again
  function tidyFromChip(e) {
    tidy();
    if (e.detail > 0) e.currentTarget.blur();
  }

  // No question asked: the list offers to bring it back (and so does Ctrl+Z).
  function deleteArt(art) {
    removeArt(art._id);
    setUndoNote(art.name);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoNote(null), UNDO_NOTE_MS);
  }

  // Say what was undone. A drag, resize or tidy only exists in the free arrangement, so undoing one
  // from another arrangement would look like nothing happened: the message says so and offers to show it.
  function undoLast() {
    if (!undoStep) return;
    undo();
    setUndoNote(null);
    clearTimeout(undoTimer.current);
    if (undoStep.freeOnly && mode !== "free") {
      showToast(`Undid: ${undoStep.label} · Free layout`, { label: "Show", run: () => chooseMode("free") });
    } else {
      showToast(`Undid: ${undoStep.label}`);
    }
  }
  const undoHidden = !!undoStep?.freeOnly && mode !== "free";   // the next undo changes something this arrangement doesn't show

  // The imported board replaces everything, so forget which art was in front or highlighted.
  function handleImport(text) {
    importBoard(text);
    clearTimeout(highlightTimer.current);
    setHighlightedArtId(null);
  }

  // ---- keyboard: the whole app can be driven without the dock
  //   N add art   M next arrangement   1-4 pick one   T tidy   C recent changes   L my arts   Ctrl+Z undo
  const keys = useRef(null);
  useLayoutEffect(() => { keys.current = { chooseMode, nextMode, mode, tidy, undoLast, isPanelOpen }; });
  useEffect(() => {
    const onKey = (e) => {
      const k = keys.current;
      if (e.key === "Escape" && k.isPanelOpen && !document.querySelector(".modal-backdrop")) { setIsPanelOpen(false); return; }
      if (e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".modal-backdrop")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); k.undoLast(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "n") { e.preventDefault(); setIsUploadOpen(true); }
      else if (key === "m") k.chooseMode(k.nextMode);
      else if (key === "t" && k.mode === "free") k.tidy();
      else if (key === "c") setIsShowingChanges((on) => !on);
      else if (key === "l") setIsPanelOpen((open) => !open);
      else if (/^[1-4]$/.test(key)) k.chooseMode(MODE_IDS[Number(key) - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <Board
        arts={arts}
        tree={tree}
        mode={mode}
        sortBy={sortBy}
        ratio={viewportRatio}
        seed={seed}
        highlightedId={highlightedArtId}
        showChanges={isShowingChanges}
        focus={focus}
        onSelect={selectArt}
        onCommit={updateLayout}
        onAdd={openUpload}
      />

      <Toast toast={toast} onClose={closeToast} />

      {/* While the dock is open, the first tap outside only closes it: it can't land on an art underneath. */}
      {isDockOpen && <div className="dock-backdrop" onClick={() => setIsDockOpen(false)} />}


      {/* Hidden below the screen edge. A mouse reveals it by hovering the bottom edge; a finger taps the handle. */}
      <div className={isDockOpen ? "dock-zone shown" : "dock-zone"}>
        <button
          className="dock-handle"
          aria-label={isDockOpen ? "Hide tools" : "Show tools"}
          aria-expanded={isDockOpen}
          onClick={() => setIsDockOpen((open) => !open)}
        ><span /></button>
        <div className="dock-shell">
          {/* one chip per arrangement that has a setting of its own; it sits just outside the pill, so it
              can come and go without changing the dock's size, and takes the colour of its arrangement */}
          {mode === "sorted" && (
            <button className="side-chip sort-chip" aria-label={`Sorted ${SORT_LABELS[sortBy]}. Change order`} onClick={cycleSort}>
              {SORT_LABELS[sortBy]}
            </button>
          )}
          {mode === "free" && (
            <button
              className="side-chip tidy-chip"
              data-tip="T"
              aria-label="Tidy up: pack every art tightly"
              disabled={arts.length < 2}
              onClick={tidyFromChip}
            ><TidyIcon /><span>Tidy</span></button>
          )}
          <nav className="dock" aria-label="Board tools" onClick={onDockClick}>
            <button
              className="dock-btn mode-btn"
              data-mode={mode}
              data-keep-open
              data-tip={`${modeLabel} · M`}
              aria-label={`Arrangement: ${modeLabel}. Switch to ${MODE_INFO[nextMode].label}`}
              onClick={() => chooseMode(nextMode)}
            ><ModeIcon /></button>

            <button
              className={isShowingChanges ? "dock-btn is-on" : "dock-btn"}
              data-tip="Changes · C"
              aria-label="Highlight recent changes"
              aria-pressed={isShowingChanges}
              data-keep-open
              onClick={() => setIsShowingChanges((on) => !on)}
            ><DiffIcon /></button>
            <button
              className="dock-btn"
              data-tip={undoStep ? `Undo: ${undoStep.label} · Ctrl+Z` : "Nothing to undo"}
              aria-label={undoStep ? `Undo ${undoStep.label}${undoHidden ? " in the free layout" : ""}` : "Undo"}
              data-keep-open
              disabled={!undoStep}
              onClick={undoLast}
            >
              <UndoIcon />
              {undoHidden && <span className="hint" />}
            </button>
            <button
              className="dock-btn"
              data-tip="My arts · L"
              aria-label="My arts"
              aria-expanded={isPanelOpen}
              onClick={() => setIsPanelOpen((open) => !open)}
            >
              <LayersIcon />
              {arts.length > 0 && <span className="badge">{arts.length}</span>}
            </button>
            <button className="dock-btn" data-tip="Export / import" aria-label="Export or import board" onClick={() => setIsDataOpen(true)}>
              <SwapIcon />
            </button>
            <span className="dock-sep" />
            <button className="dock-add" data-tip="Add art · N" aria-label="Add art" onClick={openUpload}>
              <PlusIcon />
            </button>
          </nav>
        </div>
      </div>

      <MyArtsPanel
        open={isPanelOpen}
        arts={arts}
        undoNote={undoNote}
        onUndo={undoLast}
        onClose={() => setIsPanelOpen(false)}
        onSelect={pickFromList}
        onDelete={deleteArt}
      />

      {isUploadOpen && <UploadModal arts={arts} onClose={() => setIsUploadOpen(false)} onSave={addArts} />}

      {isDataOpen && (
        <DataModal onClose={() => setIsDataOpen(false)} onExport={exportBoard} onImport={handleImport} />
      )}
    </>
  );
}
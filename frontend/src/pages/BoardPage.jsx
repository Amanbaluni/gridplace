import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import Board from "../components/Board.jsx";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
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

export default function BoardPage() {
  const viewportRatio = useViewportRatio();
  const { arts, tree, addArts, removeArt, updateLayout, tidy, undo, canUndo, exportBoard, importBoard } = useBoard(viewportRatio);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [isDockOpen, setIsDockOpen] = useState(false);   // only matters on touch screens; a mouse uses hover
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  const [highlightedArtId, setHighlightedArtId] = useState(null);
  const [undoNote, setUndoNote] = useState(null);        // the name of the art just deleted, while it can still be brought back
  const [mode, setMode] = useState(loadMode);
  const [sortBy, setSortBy] = useState(loadSort);
  const [seed, setSeed] = useState(1);      // which random collage
  const [focus, setFocus] = useState(null);  // asks the board to zoom to an art: { id, n }

  // keeps the one-week storage deadline moving for as long as the page stays open
  useEffect(() => keepAlive(), []);

  // a touch that lands anywhere outside the dock folds it away again
  useEffect(() => {
    if (!isDockOpen) return undefined;
    const onPress = (e) => { if (!e.target.closest(".dock-zone")) setIsDockOpen(false); };
    window.addEventListener("pointerdown", onPress);
    return () => window.removeEventListener("pointerdown", onPress);
  }, [isDockOpen]);

  const highlightTimer = useRef(0);
  const undoTimer = useRef(0);
  useEffect(() => () => { clearTimeout(highlightTimer.current); clearTimeout(undoTimer.current); }, []);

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

  function undoLast() {
    if (undo()) { setUndoNote(null); clearTimeout(undoTimer.current); }
  }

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
        onAdd={() => setIsUploadOpen(true)}
      />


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
              onClick={() => setIsShowingChanges((on) => !on)}
            ><DiffIcon /></button>
            <button
              className="dock-btn"
              data-tip="Undo · Ctrl+Z"
              aria-label="Undo"
              disabled={!canUndo}
              onClick={undoLast}
            ><UndoIcon /></button>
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
            <button className="dock-add" data-tip="Add art · N" aria-label="Add art" onClick={() => setIsUploadOpen(true)}>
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

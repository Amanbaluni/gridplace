import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import { useLatest } from "../hooks/useLatest.js";
import { useToast } from "../hooks/useToast.js";
import Board from "../components/Board.jsx";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
import Toast from "../components/Toast.jsx";
import UndoPrompt from "../components/UndoPrompt.jsx";
import UploadModal from "../components/UploadModal.jsx";
import DataModal from "../components/DataModal.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import { keepAlive, loadMode, saveMode, loadSort, saveSort, takeSessionNotice } from "../services/boardStorage.js";
import { MODE_IDS, SORT_KEYS } from "../utils/arrangements.js";
import { pickTracked } from "../utils/changeTracker.js";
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
const WARNING_MS = 9000;     // a warning the user has to act on stays longer

export default function BoardPage() {
  const viewportRatio = useViewportRatio();
  const { toast, showToast, hideToast } = useToast();
  // a warning the user has to act on: without it the board would be lost on reload without them knowing
  const warnSaveFailed = useCallback(() => showToast("This board can't be saved in this browser. Export a backup to keep it.", WARNING_MS), [showToast]);
  const { arts, tree, addArts, changesLayout, removeArt, removeAll, updateLayout, tidy, undo, undoStep, exportBoard, shownCoverage, refitLost } = useBoard(viewportRatio, warnSaveFailed);
  const tracked = useMemo(() => pickTracked(arts), [arts]);   // the arts whose changes can be shown
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [imported, setImported] = useState(null);       // a backup whose arts are being picked: { arts, layout, ratio }
  const [isClearing, setIsClearing] = useState(false);  // asking about "delete all"
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [isDockOpen, setIsDockOpen] = useState(false);   // only matters on touch screens; a mouse uses hover
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  const [highlightedArtId, setHighlightedArtId] = useState(null);
  const [undoNote, setUndoNote] = useState(null);        // the name of the art just deleted, while it can still be brought back
  const [asked, setAsked] = useState(null);              // the change Undo is asking about
  const [mode, setMode] = useState(loadMode);
  const [sortBy, setSortBy] = useState(loadSort);
  const [seed, setSeed] = useState(1);      // which random collage
  const [focus, setFocus] = useState(null);  // asks the board to zoom to an art: { id, n }

  // keeps the one-week storage deadline moving for as long as the page stays open
  useEffect(() => keepAlive(), []);

  // Explain a storage deadline that was reached while the page was closed or asleep, instead of
  // letting a board quietly disappear.
  useEffect(() => {
    const notice = takeSessionNotice();
    if (notice?.kind === "cleared") {
      showToast("Your saved board was cleared after 7 days without a visit. Export a backup to keep one.", WARNING_MS);
    } else if (notice?.kind === "expiring") {
      const hours = `${notice.hours} hour${notice.hours === 1 ? "" : "s"}`;
      showToast(`Your saved board had ${hours} left before being cleared. It is now kept for another week; export a backup to be safe.`, WARNING_MS);
    }
  }, [showToast]);

  // A saved layout can fill much less of the screen after a phone turns or a window gets another
  // shape. The saved arrangement is deliberately kept (see useBoard), so this says so once and the
  // Tidy chip beside the dock offers the one-click, undoable fix.
  const fitNoticed = useRef(false);
  const fitPercent = Math.round(shownCoverage * 100);
  useEffect(() => {
    if (!refitLost || mode !== "free" || !arts.length) { fitNoticed.current = false; return; }
    if (fitNoticed.current || toast) return;   // don't talk over another message
    const timer = setTimeout(() => {
      fitNoticed.current = true;
      showToast(`This layout fills ${fitPercent}% of this screen's shape. Fit repacks it; Undo brings the old layout back.`, WARNING_MS);
    }, 700);
    return () => clearTimeout(timer);
  }, [refitLost, mode, arts.length, fitPercent, toast, showToast]);

  // the Back button of a phone or browser folds away what is open, newest first (the zoomed-in view is
  // another layer, see Board.jsx), instead of leaving the page
  useBackLayer(isDockOpen, () => setIsDockOpen(false));
  useBackLayer(isPanelOpen, () => setIsPanelOpen(false));

  const highlightTimer = useRef(0);
  const undoTimer = useRef(0);
  useEffect(() => () => { clearTimeout(highlightTimer.current); clearTimeout(undoTimer.current); }, []);
  const openUpload = useCallback(() => setIsUploadOpen(true), []);   // steady, so the board isn't redrawn for it

  // While the dock is open, a press on the board closes it. The board is told, so that press doesn't
  // also open an art. (No sheet over the board: that blocked dragging and let a pinch zoom the page.)
  const dockOpenRef = useLatest(isDockOpen);
  const closeDockOnPress = useCallback(() => {
    if (!dockOpenRef.current) return false;
    setIsDockOpen(false);
    return true;
  }, [dockOpenRef]);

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
    setAsked(null);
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
    removeArt(art._id, art.name);
    setUndoNote(art.name);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoNote(null), UNDO_NOTE_MS);
  }

  function applyUndo() {
    setAsked(null);
    setUndoNote(null);
    clearTimeout(undoTimer.current);
    undo();
    showToast(`Undid: ${undoStep.label}`);
  }

  // Undo from the dock or Ctrl+Z. Two kinds of change are asked about first: bringing back a deleted
  // art, and a drag, resize or tidy while another arrangement is showing (it could not be seen there).
  function undoLast() {
    if (!undoStep) return;
    if (undoStep.restores || (undoStep.freeOnly && mode !== "free")) {
      hideToast();   // it would sit under the question on a narrow screen
      setAsked(undoStep);
    }
    else applyUndo();
  }
  const undoHidden = !!undoStep?.freeOnly && mode !== "free";   // the next undo changes something this arrangement doesn't show
  // the question goes away by itself if the change it is about is no longer the next one to undo
  const prompt = asked && asked === undoStep && !(asked.freeOnly && mode === "free") ? asked : null;
  const closePrompt = () => setAsked(null);
  useBackLayer(!!prompt, closePrompt);
  let notice = null;
  if (prompt?.restores) notice = { kind: "restore", title: "Restore art?", detail: "Last action: Deleted", bold: `“${prompt.name}”` };
  else if (prompt) {
    const name = arts.find((a) => a._id === prompt.id)?.name;
    const last = name ? `${prompt.type === "resize" ? "Resized" : "Moved"} “${name}”` : "Tidied the layout";
    notice = { kind: "layout", title: "Go to free layout?", detail: "free layout:", bold: last };
  }

  // "Go to Free" only switches the view; pressing Undo there is what undoes. "OK" restores the art.
  function confirmPrompt() {
    if (!prompt) return;
    if (!prompt.restores) { closePrompt(); chooseMode("free"); }
    else applyUndo();
  }

  // A backup never goes straight onto the board: its arts are listed first, like any other add.
  function handleImport(backup) {
    setImported(backup);
    setIsUploadOpen(true);
  }
  function closeUpload() {
    setIsUploadOpen(false);
    setImported(null);
  }

  function deleteAll() {
    const name = `all ${arts.length} arts`;
    removeAll(name);
    setIsClearing(false);
    setHighlightedArtId(null);
    setUndoNote(name);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoNote(null), UNDO_NOTE_MS);
  }

  // say what the red marks mean at the moment they are switched on
  function toggleChanges() {
    if (!isShowingChanges) {
      const skipped = arts.length - tracked.size;
      showToast(`Red shows pixels changed since you switched this on${skipped ? ` (not for ${skipped} art${skipped > 1 ? "s" : ""} too large to track)` : ""}`);
    }
    setIsShowingChanges(!isShowingChanges);
  }

  // ---- keyboard: the whole app can be driven without the dock
  //   N add art   M next arrangement   1-4 pick one   T tidy   C recent changes   L my arts   Ctrl+Z undo
  const keys = useLatest({ toggleChanges, chooseMode, nextMode, mode, tidy, undoLast });
  useEffect(() => {
    const onKey = (e) => {
      if (!e.key) return;   // some autofill events have no key
      const k = keys.current;
      if (e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".modal-backdrop")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); k.undoLast(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "n") { e.preventDefault(); setIsUploadOpen(true); }
      else if (key === "m") k.chooseMode(k.nextMode);
      else if (key === "t" && k.mode === "free") k.tidy();
      else if (key === "c") k.toggleChanges();
      else if (key === "l") setIsPanelOpen((open) => !open);
      else if (/^[1-4]$/.test(key)) k.chooseMode(MODE_IDS[Number(key) - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys]);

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
        tracked={tracked}
        showChanges={isShowingChanges}
        focus={focus}
        onSelect={selectArt}
        onCommit={updateLayout}
        onAdd={openUpload}
        onBoardPress={closeDockOnPress}
      />

      <Toast toast={toast} />
      <UndoPrompt notice={notice} onConfirm={confirmPrompt} onClose={closePrompt} />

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
              data-tip={refitLost ? `${fitPercent}% fits · T` : "T"}
              aria-label={refitLost
                ? `Fit to this screen: the layout fills ${fitPercent}% now. Pack every art tightly`
                : "Tidy up: pack every art tightly"}
              disabled={arts.length < 2}
              onClick={tidyFromChip}
            ><TidyIcon /><span>{refitLost ? `Fit ${fitPercent}%` : "Tidy"}</span></button>
          )}
          <nav className="dock" aria-label="Board tools" onClick={onDockClick}>
            <button
              className="dock-btn mode-btn"
              data-mode={mode}
              data-keep-open
              data-tip={`${modeLabel} · M`}
              aria-label={`Arrangement: ${modeLabel}. Switch to ${MODE_INFO[nextMode].label}`}
              onClick={() => chooseMode(nextMode)}
            ><ModeIcon /><small>{modeLabel}</small></button>

            <button
              className={isShowingChanges ? "dock-btn is-on" : "dock-btn"}
              data-tip="Changes · C"
              aria-label="Highlight recent changes"
              aria-pressed={isShowingChanges}
              data-keep-open
              onClick={toggleChanges}
            ><DiffIcon /><small>Changes</small></button>
            <button
              className="dock-btn"
              data-tip={undoStep ? `Undo: ${undoStep.label} · Ctrl+Z` : "Nothing to undo"}
              aria-label={undoStep ? `Undo ${undoStep.label}${undoHidden ? " (free layout)" : ""}` : "Undo"}
              data-keep-open
              disabled={!undoStep}
              onClick={undoLast}
            >
              <UndoIcon /><small>Undo</small>
              {undoHidden && <span className="hint" />}
            </button>
            <button
              className="dock-btn"
              data-tip="My arts · L"
              aria-label="My arts"
              aria-expanded={isPanelOpen}
              onClick={() => setIsPanelOpen((open) => !open)}
            >
              <LayersIcon /><small>My arts</small>
              {arts.length > 0 && <span className="badge">{arts.length}</span>}
            </button>
            <button className="dock-btn" data-tip="Export / import" aria-label="Export or import board" onClick={() => setIsDataOpen(true)}>
              <SwapIcon /><small>Backup</small>
            </button>
            <span className="dock-sep" />
            <button className="dock-add" data-tip="Add art · N" aria-label="Add art" onClick={openUpload}>
              <PlusIcon /><small>Add</small>
            </button>
          </nav>
        </div>
      </div>

      <MyArtsPanel
        open={isPanelOpen}
        arts={arts}
        undoNote={undoStep?.name === undoNote ? undoNote : null}
        onUndo={applyUndo}
        onClose={() => setIsPanelOpen(false)}
        onSelect={pickFromList}
        onDelete={deleteArt}
        onDeleteAll={() => setIsClearing(true)}
      />

      {isUploadOpen && (
        <UploadModal
          arts={arts}
          imported={imported?.arts}
          changesLayout={changesLayout}
          onClose={closeUpload}
          onSave={(list) => addArts(list, imported)}
        />
      )}

      {isClearing && (
        <ConfirmDialog
          danger
          title="Delete all arts?"
          detail={`This removes all ${arts.length} arts from the board. Undo can bring them back until you reload.`}
          confirmLabel="Delete all"
          onConfirm={deleteAll}
          onCancel={() => setIsClearing(false)}
        />
      )}

      {isDataOpen && (
        <DataModal onClose={() => setIsDataOpen(false)} onExport={exportBoard} onImport={handleImport} />
      )}
    </>
  );
}
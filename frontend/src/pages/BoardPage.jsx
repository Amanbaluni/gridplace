import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import { useLatest } from "../hooks/useLatest.js";
import { useKeyboardInset } from "../hooks/useKeyboardInset.js";
import { useToast } from "../hooks/useToast.js";
import Board from "../components/Board.jsx";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
import StatusRail from "../components/StatusRail.jsx";
import UploadModal from "../components/UploadModal.jsx";
import DataModal from "../components/DataModal.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import { keepAlive, loadMode, saveMode, loadSort, saveSort, takeSessionNotice, takeLoadReport,
  getSaveState, subscribeSaveState, retrySave, restoreSavedBoard, discardQuarantine, releaseExcluded,
  hasSeenHint, markHintSeen } from "../services/persistence.js";
import { downloadJson } from "../services/boardFile.js";
import QuarantineDialog from "../components/QuarantineDialog.jsx";
import ExcludedArtsDialog from "../components/ExcludedArtsDialog.jsx";
import { MODE_IDS, SORT_KEYS } from "../utils/arrangements.js";
import { pickTracked } from "../utils/changeTracker.js";
import { CollageIcon, DiffIcon, FitIcon, FolderIcon, FreeIcon, GripIcon, GridIcon, LayersIcon, PlusIcon, SortNameIcon, SortNewestIcon, SortSizeIcon, SortedIcon, TidyIcon, UndoIcon } from "../components/Icons.jsx";

// the arrangements, in the order the dock button cycles through them (keys 1-4 jump straight to one)
const MODE_INFO = {
  grid: { label: "Grid", Icon: GridIcon },
  sorted: { label: "Sorted", Icon: SortedIcon },
  collage: { label: "Collage", Icon: CollageIcon },
  free: { label: "Free", Icon: FreeIcon },
};

const SORT_LABELS = { name: "A–Z", newest: "Newest", size: "Largest" };
// One glyph per order: the cycling button shows its state in the icon, which is all a phone has.
const SORT_ICONS = { name: SortNameIcon, newest: SortNewestIcon, size: SortSizeIcon };

const HIGHLIGHT_MS = 1100;   // how long the yellow outline of a picked art stays before it fades
const DOCK_HIDE_GRACE_MS = 500;   // matches the CSS hide (300ms pause + 180ms slide): an inert shell can't be re-hovered, so `inert` must not land first
const UNDO_NOTE_MS = 6000;   // how long "deleted · undo" stays in the list
const WARNING_MS = 9000;     // a warning the user has to act on stays longer
const SAVE_WARNING = "This board can't be saved in this browser. Export a backup to keep it.";

export default function BoardPage() {
  const viewportRatio = useViewportRatio();
  const { toast, showToast, hideToast } = useToast();
  // a warning the user has to act on: without it the board would be lost on reload without them knowing
  const warnSaveFailed = useCallback(() => showToast(SAVE_WARNING, WARNING_MS), [showToast]);
  const { arts, tree, addArts, changesLayout, removeArt, removeAll, updateLayout, tidy, undo, undoStep, exportBoard,
    saveNow, shownCoverage, refitLost, adoption, dismissAdoption } = useBoard(viewportRatio, warnSaveFailed);
  const tracked = useMemo(() => pickTracked(arts), [arts]);   // the arts whose changes can be shown
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [imported, setImported] = useState(null);       // a backup whose arts are being picked: { arts, layout, ratio }
  const [isClearing, setIsClearing] = useState(false);  // asking about "delete all"
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [isDockOpen, setIsDockOpen] = useState(false);   // only matters on touch screens; a mouse uses hover
  const [dockHover, setDockHover] = useState(false);     // a mouse is on the dock: it is shown (see 6.2)
  const [dockFocus, setDockFocus] = useState(false);     // the keyboard is inside the dock (or coming back to it)
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  const [firstRun, setFirstRun] = useState(() => !hasSeenHint());   // the dock and the empty state teach once
  const [nameFlash, setNameFlash] = useState(null);      // { n, text }: the art the keyboard just moved to
  const [highlightedArtId, setHighlightedArtId] = useState(null);
  const [undoNote, setUndoNote] = useState(null);        // the name of the art just deleted, while it can still be brought back
  const [asked, setAsked] = useState(null);              // the change Undo is asking about
  const [mode, setMode] = useState(loadMode);
  const [sortBy, setSortBy] = useState(loadSort);
  const [seed, setSeed] = useState(1);      // which random collage
  const [focus, setFocus] = useState(null);  // asks the board to zoom to an art: { id, n }
  // The load report is produced while useBoard reads the saved board (before this render finishes).
  const [loadReport] = useState(takeLoadReport);
  const [excluded, setExcluded] = useState(() => (loadReport.excluded.length ? loadReport.excluded : null));
  const [quarantine, setQuarantine] = useState(() => loadReport.quarantine);
  const [recoveryError, setRecoveryError] = useState("");
  const [expiryNotice, setExpiryNotice] = useState(null);
  const saveState = useSyncExternalStore(subscribeSaveState, getSaveState, getSaveState);

  // A save that starts working again must not leave "can't be saved" behind. Only that message is
  // cleared: a toast that replaced it belongs to something the user just did.
  const saveWasFailing = useRef(false);
  useEffect(() => {
    if (!saveState.ok) { saveWasFailing.current = true; return; }
    if (!saveWasFailing.current) return;
    saveWasFailing.current = false;
    if (toast?.text === SAVE_WARNING) hideToast();
  }, [saveState.ok, toast, hideToast]);

  // keeps the 30-day storage deadline moving for as long as the page stays open
  useEffect(() => keepAlive(), []);
  // reserves the keyboard's band on a phone so a dialog never traps the field being typed into
  useKeyboardInset();

  // Explain a storage deadline that was reached while the page was closed or asleep, instead of
  // letting a board quietly disappear. The warning itself offers Export.
  useEffect(() => {
    const notice = takeSessionNotice();
    if (notice?.kind === "cleared") {
      showToast("Your saved board was cleared after 30 days without a visit. Export a backup to keep one.", WARNING_MS);
    } else if (notice?.kind === "expiring") {
      // eslint-disable-next-line react/set-state-in-effect -- a one-shot notice read from storage after mount
      setExpiryNotice(notice);
    }
  }, [showToast]);

  const exportBackup = useCallback(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    downloadJson(exportBoard(), `gridplace-board-${today}.json`);
  }, [exportBoard]);

  function restoreQuarantined() {
    const result = restoreSavedBoard();
    if (result.ok) window.location.reload();
    else setRecoveryError(result.message);
  }

  // Closing the "not loaded" list is the point at which its arts may leave the saved board: the raw
  // entries have been offered as a download, and the board is written straight away with what is on
  // screen, so a reload does not ask again.
  function closeExcluded() {
    releaseExcluded();
    setExcluded(null);
    saveNow();
  }
  function discardQuarantined() {
    // No reload: the page is already showing the empty board that the unreadable text could not
    // produce. Reloading would mount an empty board and save it straight away, which would put a
    // brand-new document in the very key the user just chose to empty.
    discardQuarantine();
    setQuarantine(null);
    setRecoveryError("");
  }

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

  // Closing the drawer hands the keyboard back to the cell that opened it, like the dialogs do.
  // `dockFocus` is raised first: a closed dock is inert (6.2), so the cell could not take the focus.
  const artsBtnRef = useRef(null);
  const returnFocusToDock = useRef(false);
  const closePanel = useCallback(() => {
    setIsPanelOpen(false);
    returnFocusToDock.current = true;
    setDockFocus(true);
  }, []);
  useEffect(() => {
    if (!returnFocusToDock.current) return;
    returnFocusToDock.current = false;
    const button = artsBtnRef.current;
    if (!button) return;
    button.focus({ preventScroll: true });
    if (document.activeElement !== button) setDockFocus(false);   // nothing to hold the dock out for
  }, [isPanelOpen]);
  useBackLayer(isPanelOpen, closePanel);

  // The dock is "shown" whenever it is really in front of the user: opened by hand, held out by the
  // first-run teaching state, hovered by a mouse, or holding the keyboard. Only then are its cells in
  // the tab order and the accessibility tree; at rest the handle is the way in.
  const dockShown = isDockOpen || firstRun || dockHover || dockFocus;

  // Leaving the zone starts a grace timer instead of dropping `dockHover` at once: the CSS already waits
  // 300ms before sliding away, and an inert shell (see `dockShown`) is excluded from hit-testing, so an
  // instant drop would make the dock unrecoverable until the pointer finds the handle again (6.2).
  const dockHoverTimer = useRef(0);
  function onDockPointerEnter(e) {
    if (e.pointerType !== "mouse") return;
    clearTimeout(dockHoverTimer.current);
    setDockHover(true);
  }
  function onDockPointerLeave(e) {
    if (e.pointerType !== "mouse") return;
    clearTimeout(dockHoverTimer.current);
    dockHoverTimer.current = setTimeout(() => setDockHover(false), DOCK_HIDE_GRACE_MS);
  }

  const highlightTimer = useRef(0);
  const undoTimer = useRef(0);
  const nameTimer = useRef(0);
  const nameCount = useRef(0);
  const firstRunRef = useLatest(firstRun);
  useEffect(() => () => { clearTimeout(dockHoverTimer.current); clearTimeout(highlightTimer.current); clearTimeout(undoTimer.current); clearTimeout(nameTimer.current); }, []);

  // The first real use of a tool ends the teaching state for good. A hint flag that is prefixed, so
  // `wipeSaved()` clears it along with the board.
  const firstToolUse = useCallback(() => {
    if (!firstRunRef.current) return;
    firstRunRef.current = false;
    markHintSeen();
    setFirstRun(false);
  }, [firstRunRef]);

  // The rail owns the DOM and the timer; the board only says which art it moved to.
  const flashArtName = useCallback((text) => {
    setNameFlash({ n: ++nameCount.current, text });
    clearTimeout(nameTimer.current);
    nameTimer.current = setTimeout(() => setNameFlash(null), 2200);
  }, []);

  const openUpload = useCallback(() => { firstToolUse(); setIsUploadOpen(true); }, [firstToolUse]);   // steady, so the board isn't redrawn for it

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
    firstToolUse();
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
    firstToolUse();
    if (!button.hasAttribute("data-keep-open")) setIsDockOpen(false);
    if (e.detail > 0) button.blur();
  }

  // On a phone the dock's cells carry no labels, so a press on the mode's own setting has to say what
  // it just did; with a mouse the label already flipped and a toast would only repeat it.
  function announceSetting(text) {
    if (window.matchMedia("(max-width: 640px)").matches) showToast(text);
  }

  // the sorted gallery's order button: cycles A–Z / newest / size
  const nextSort = SORT_LABELS[SORT_KEYS[(SORT_KEYS.indexOf(sortBy) + 1) % SORT_KEYS.length]];
  const SortGlyph = SORT_ICONS[sortBy] ?? SortNameIcon;
  function cycleSort(e) {
    const next = SORT_KEYS[(SORT_KEYS.indexOf(sortBy) + 1) % SORT_KEYS.length];
    setSortBy(next);
    saveSort(next);
    announceSetting(`Order: ${SORT_LABELS[next]}`);
    if (e.detail > 0) e.currentTarget.blur();
  }
  // the free arrangement's chip: packs every art tightly again
  function tidyFromChip(e) {
    firstToolUse();
    tidy();
    announceSetting(refitLost ? "Fitted the layout to this screen" : "Packed the layout tightly");
    if (e.detail > 0) e.currentTarget.blur();
  }

  // The user finished dragging or resizing: this is a tool use too.
  function commitLayout(shown, change) {
    firstToolUse();
    updateLayout(shown, change);
  }

  // No question asked: the list offers to bring it back (and so does Ctrl+Z).
  function deleteArt(art) {
    firstToolUse();
    removeArt(art._id, art.name);
    setUndoNote(art.name);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoNote(null), UNDO_NOTE_MS);
  }

  function applyUndo() {
    firstToolUse();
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
  const closePrompt = () => { setAsked(null); if (adoption) dismissAdoption(); };
  useBackLayer(!!prompt || !!adoption, closePrompt);
  let notice = null;
  if (adoption) {
    notice = { kind: "replaced", title: `Board replaced by ${adoption.label}`, detail: "Undo brings back this tab's version.", bold: "" };
  } else if (prompt?.restores) notice = { kind: "restore", title: "Restore art?", detail: "Deleted", bold: `“${prompt.name}”` };
  else if (prompt) {
    const name = arts.find((a) => a._id === prompt.id)?.name;
    notice = name
      ? { kind: "layout", title: "Go to free layout?", detail: prompt.type === "resize" ? "Resized" : "Moved", bold: `“${name}”` }
      : { kind: "layout", title: "Go to free layout?", detail: "Tidied the layout", bold: "" };
  }

  // The arrow only switches the view to free; pressing Undo there is what undoes. On the other
  // questions the same arrow restores the art (or this tab's board).
  function confirmPrompt() {
    if (adoption) { applyUndo(); return; }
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
    firstToolUse();
    const name = `all ${arts.length} arts`;
    removeAll(name);
    setIsClearing(false);
    setHighlightedArtId(null);
    setUndoNote(name);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoNote(null), UNDO_NOTE_MS);
  }

  // say what the cyan marks mean at the moment they are switched on
  function toggleChanges() {
    firstToolUse();
    if (!isShowingChanges) {
      const { overBudget } = tracked;
      const left = overBudget.length
        ? ` (not tracked: ${overBudget.length} ${overBudget.length === 1 ? "art" : "arts"} — this board is over this device's memory limit; see My arts)`
        : "";
      showToast(`Cyan shows pixels that changed since you turned Compare on${left}`);
    }
    setIsShowingChanges(!isShowingChanges);
  }

  // ---- keyboard: the whole app can be driven without the dock
  //   N add art   M next arrangement   1-4 pick one   T tidy   C recent changes   L my arts   Ctrl+Z undo
  const keys = useLatest({ toggleChanges, chooseMode, nextMode, mode, tidy, undoLast, firstToolUse, asked });
  useEffect(() => {
    const onKey = (e) => {
      if (!e.key) return;   // some autofill events have no key
      const k = keys.current;
      if (e.target.closest?.("input, textarea, select, [contenteditable], .status-rail, .panel, .dock-zone")
        || document.querySelector(".modal-backdrop")) return;
      // a question owns the keyboard: a stray shortcut must not throw the undo question away
      if (k.asked) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); k.undoLast(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // Every branch is a tool use, so the first one ends the teaching state (the dock hides at rest).
      if (key === "n") { e.preventDefault(); k.firstToolUse(); setIsUploadOpen(true); }
      else if (key === "m") { k.firstToolUse(); k.chooseMode(k.nextMode); }
      else if (key === "t" && k.mode === "free") { k.firstToolUse(); k.tidy(); }
      else if (key === "c") k.toggleChanges();   // shows its own message, and ends the teaching state
      else if (key === "l") { k.firstToolUse(); setIsPanelOpen((open) => !open); }
      else if (/^[1-4]$/.test(key)) { k.firstToolUse(); k.chooseMode(MODE_IDS[Number(key) - 1]); }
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
        firstRun={firstRun}
        highlightedId={highlightedArtId}
        tracked={tracked.ids}
        showChanges={isShowingChanges}
        focus={focus}
        onSelect={selectArt}
        onCommit={commitLayout}
        onAdd={openUpload}
        onNameFlash={flashArtName}
        onBoardPress={closeDockOnPress}
      />

      {/* One message at a time, in priority order: a lost board, a deadline, a question, a toast,
          then the name of the art the keyboard moved to. */}
      <StatusRail
        save={quarantine ? null : saveState}
        expiry={saveState.ok ? expiryNotice : null}
        prompt={notice}
        toast={toast}
        nameFlash={nameFlash}
        onExport={exportBackup}
        onRetry={retrySave}
        onDismissExpiry={() => setExpiryNotice(null)}
        onConfirmPrompt={confirmPrompt}
        onClosePrompt={closePrompt}
      />

      {quarantine && (
        <QuarantineDialog
          quarantine={quarantine}
          error={recoveryError}
          onRestore={restoreQuarantined}
          onDiscard={discardQuarantined}
        />
      )}
      {excluded && (
        <ExcludedArtsDialog excluded={excluded} onClose={closeExcluded} />
      )}

      {/* Hidden below the screen edge. A mouse reveals it by hovering the bottom edge; a finger taps the handle. */}
      <div
        className={isDockOpen ? "dock-zone shown" : "dock-zone"}
        data-first-run={firstRun ? "" : undefined}
        onPointerEnter={onDockPointerEnter}
        onPointerLeave={onDockPointerLeave}
      >
        <button
          className="dock-handle"
          aria-label={isDockOpen ? "Hide tools" : "Show tools"}
          aria-expanded={isDockOpen}
          onClick={() => setIsDockOpen((open) => !open)}
        ><span className="handle-bars"><GripIcon /></span></button>
        <div
          className="dock-shell"
          inert={!dockShown}
          aria-hidden={!dockShown}
          onFocus={() => setDockFocus(true)}
          onBlur={() => setDockFocus(false)}
        >
          <nav className="dock" aria-label="Board tools" onClick={onDockClick}>
            {/* A mode with a setting of its own hangs one block off the row's left edge: Tidy in the
                free layout, the sort order in Sorted. It sits outside the bar, so the six tools keep
                their places and the dock never shifts when the setting appears or leaves. */}
            {mode === "sorted" && (
              <button
                className="dock-btn dock-context"
                data-keep-open
                data-tip={`Order: ${SORT_LABELS[sortBy]}`}
                aria-label={`Sorted ${SORT_LABELS[sortBy]}. Change to ${nextSort}`}
                onClick={cycleSort}
              ><SortGlyph /><small>{SORT_LABELS[sortBy]}</small></button>
            )}
            {mode === "free" && (
              <button
                className="dock-btn dock-context"
                data-keep-open
                data-tip={refitLost ? `Fit to screen · fills ${fitPercent}% now · T` : "Tidy up · T"}
                aria-label={refitLost
                  ? `Fit to this screen: the layout fills ${fitPercent}% now. Pack every art tightly`
                  : "Tidy up: pack every art tightly"}
                disabled={arts.length < 2}
                onClick={tidyFromChip}
              >{refitLost ? <FitIcon /> : <TidyIcon />}<small>{refitLost ? "Fit" : "Tidy"}</small></button>
            )}

            <button
              className="dock-btn mode-btn"
              data-keep-open
              data-tip={`${modeLabel} · M`}
              aria-label={`Arrangement: ${modeLabel}. Switch to ${MODE_INFO[nextMode].label}`}
              onClick={() => chooseMode(nextMode)}
            ><ModeIcon /><small>{modeLabel}</small></button>

            <button
              className={isShowingChanges ? "dock-btn is-on" : "dock-btn"}
              data-tip="Compare · C"
              aria-label="Compare recent changes"
              aria-pressed={isShowingChanges}
              data-keep-open
              onClick={toggleChanges}
            ><DiffIcon /><small>Compare</small></button>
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
              ref={artsBtnRef}
              className="dock-btn"
              data-tip="My arts · L"
              aria-label="My arts"
              aria-expanded={isPanelOpen}
              onClick={() => setIsPanelOpen((open) => !open)}
            >
              <LayersIcon /><small>My arts</small>
              {arts.length > 0 && <span className="badge">{arts.length}</span>}
            </button>
            <button className="dock-btn" data-tip="Files · export or import" aria-label="Export or import board" onClick={() => setIsDataOpen(true)}>
              <FolderIcon /><small>Files</small>
            </button>
            <button className="dock-btn is-add" data-tip="Add art · N" aria-label="Add art" onClick={openUpload}>
              <PlusIcon /><small>Add</small>
            </button>
          </nav>
        </div>
      </div>

      <MyArtsPanel
        open={isPanelOpen}
        arts={arts}
        selectedId={highlightedArtId}
        savedAt={saveState.savedAt}
        undoNote={undoStep?.name === undoNote ? undoNote : null}
        onUndo={applyUndo}
        onClose={closePanel}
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
          onSave={(list) => { firstToolUse(); return addArts(list, imported); }}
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
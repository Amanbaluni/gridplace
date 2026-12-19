import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useToolsFocus } from "../hooks/useToolsFocus.js";
import { useThemePopover } from "../hooks/useThemePopover.js";
import { useUndoPrompt } from "../hooks/useUndoPrompt.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import { useLatest } from "../hooks/useLatest.js";
import { useKeyboardInset } from "../hooks/useKeyboardInset.js";
import { useToast } from "../hooks/useToast.js";
import { useTheme } from "../hooks/useTheme.js";
import ThemePopover from "../components/ThemePopover.jsx";
import Board from "../components/Board.jsx";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
import StatusRail from "../components/StatusRail.jsx";
import UploadModal from "../components/UploadModal.jsx";
import DataModal from "../components/DataModal.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import { keepAlive, loadMode, saveMode, loadSort, saveSort, takeSessionNotice, takeLoadReport,
  getSaveState, subscribeSaveState, retrySave, restoreSavedBoard, discardQuarantine, releaseExcluded,
  hasSeenHint, markHintSeen, hasSeenGripHint, markGripHintSeen } from "../services/persistence.js";
import { downloadJson } from "../services/boardFile.js";
import { nextTheme } from "../theme/themeStore.js";
import QuarantineDialog from "../components/QuarantineDialog.jsx";
import ExcludedArtsDialog from "../components/ExcludedArtsDialog.jsx";
import { MODE_IDS, SORT_KEYS } from "../board/model/layout/arrangements.js";
import { pickTracked } from "../utils/changeTracker.js";
import { CollageIcon, FreeIcon, GripIcon, GridIcon, SortNameIcon, SortNewestIcon, SortSizeIcon, SortedIcon } from "../components/Icons.jsx";
import HandleTray from "../components/HandleTray.jsx";
import { statsEnabled } from "../services/artStatsConfig.js";

// Lazy: the stats panel (and its snap/compute services) only load on first use,
// keeping them out of the main bundle.
const ArtStatsPanel = lazy(() => import("../components/ArtStatsPanel.jsx"));

// the arrangements, in the order the tray button cycles through them (keys 1-4 jump straight to one)
const MODE_INFO = {
  grid: { label: "Grid", Icon: GridIcon },
  sorted: { label: "Sorted", Icon: SortedIcon },
  collage: { label: "Collage", Icon: CollageIcon },
  free: { label: "Free", Icon: FreeIcon },
};

const SORT_LABELS = { name: "A–Z", newest: "Newest", size: "Largest" };
const SORT_FULL = { name: "A to Z", newest: "newest first", size: "largest first" };
// One glyph per order, shown in the sorted strip's three segments.
const SORT_ICONS = { name: SortNameIcon, newest: SortNewestIcon, size: SortSizeIcon };

// Static tray tables, built once at module load: rebuilding them per render handed HandleTray
// fresh arrays/objects every time, defeating Board's memo for no reason.
const trayModes = MODE_IDS.map((id) => ({ id, label: MODE_INFO[id].label, Icon: MODE_INFO[id].Icon }));
const sortOptions = SORT_KEYS.map((id) => ({
  id, label: SORT_LABELS[id], full: SORT_FULL[id], Icon: SORT_ICONS[id],
}));

const HIGHLIGHT_MS = 1100;   // how long the accent outline of a picked art stays before it fades
const WARNING_MS = 9000;     // a warning the user has to act on stays longer
const SAVE_WARNING = "This board can't be saved in this browser. Export a backup to keep it.";

export default function BoardPage() {
  const viewportRatio = useViewportRatio();
  const { toast, showToast, hideToast } = useToast();
  // a warning the user has to act on: without it the board would be lost on reload without them knowing
  const warnSaveFailed = useCallback(() => showToast(SAVE_WARNING, WARNING_MS), [showToast]);
  const { arts, tree, home, addArts, removeArt, removeAll, updateLayout, tidy, undo, undoStep, homeRatio, exportBoard,
    saveNow, shownCoverage, refitLost, adoption, dismissAdoption } = useBoard(viewportRatio, warnSaveFailed);
  const tracked = useMemo(() => pickTracked(arts), [arts]);   // the arts whose changes can be shown
  const handleBtnRef = useRef(null);   // the handle button (theme popover + panel close return focus here)
  const artsBtnRef = useRef(null);     // the panel's Arts button (drawer close returns focus here)
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [imported, setImported] = useState(null);       // a backup whose arts are being picked: { arts, layout, ratio, statsTemplates? }
  const [isClearing, setIsClearing] = useState(false);  // asking about "delete all"
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);   // the handle click toggles the panel; it then stays open
  const { theme, modeSetting, setTheme, cycleMode } = useTheme();
  // The handle's theme popover: hold / middle-click / Space-hold gestures and hint
  // (useThemePopover). Alt+T / Alt+L fast-cycle theme/mode instead (see keys below).
  const {
    themeOpen, themeHintSeen, themeAutoFocus, closeThemePopover, pickTheme, consumeClick,
    onHandlePointerDown, onHandlePointerMove, onHandleAuxClick, cancelHold, beginHold, endHold,
  } = useThemePopover({ handleBtnRef, setToolsOpen, setTheme });
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  const [firstRun, setFirstRun] = useState(() => !hasSeenHint());   // the panel (with arts) and the empty state teach once
  const [nameFlash, setNameFlash] = useState(null);      // { n, text }: the art the keyboard just moved to
  const [highlightedArtId, setHighlightedArtId] = useState(null);
  // The persistent selection behind the AT attributes (aria-selected/activedescendant): set on
  // every pick, never timer-cleared — only the visible outline (highlightedArtId) fades.
  const [selectedArtId, setSelectedArtId] = useState(null);
  const [mode, setMode] = useState(loadMode);
  const [sortBy, setSortBy] = useState(loadSort);
  const [seed, setSeed] = useState(1);      // which random collage
  const [focus, setFocus] = useState(null);  // asks the board to zoom to an art: { id, n }
  const [focusedArtId, setFocusedArtId] = useState(null); // art actually in single-art focus (stats button/panel)
  const [statsArtId, setStatsArtId] = useState(null);     // art whose stats panel is open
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

  // Stats plumbing (dynamic imports keep it out of the main bundle): register
  // the IndexedDB wipe hook once, and prune orphaned snapped templates once
  // the loaded board is known.
  const statsStoreReady = useRef(false);
  useEffect(() => {
    if (statsStoreReady.current || !arts.length) return;
    import("../services/snappedStore.js")
      .then((m) => { m.hookSnappedWipe(); statsStoreReady.current = true; return m.pruneSnapped(arts); })
      .catch(() => { /* leave the guard unset so a later arts change retries */ });
  }, [arts]);

  const onFocusChange = useCallback((id) => setFocusedArtId((prev) => (prev === id ? prev : id)), []);
  const openStats = useCallback((id) => setStatsArtId(id), []);
  const closeStats = useCallback(() => setStatsArtId(null), []);
  const statsArt = statsArtId ? arts.find((a) => a._id === statsArtId) ?? null : null;
  // The panel belongs to the focused art: unfocusing or focusing another art closes it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- closing a stale panel is a one-shot sync with focus state
    if (statsArtId && focusedArtId !== statsArtId) setStatsArtId(null);
  }, [statsArtId, focusedArtId]);

  // Closing the stats panel returns focus to its opener (the Stats button,
  // remounted now that the panel is shut) or to the board if focus moved on.
  const prevStatsOpenRef = useRef(false);
  useEffect(() => {
    const was = prevStatsOpenRef.current;
    prevStatsOpenRef.current = !!statsArtId;
    if (!was || statsArtId) return undefined;
    const raf = requestAnimationFrame(() => {
      (document.querySelector(".art-stats-btn") ?? document.querySelector(".board"))?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [statsArtId]);
  // reserves the keyboard's band on a phone so a dialog never traps the field being typed into
  useKeyboardInset();

  // Explain a storage deadline that was reached while the page was closed or asleep, instead of
  // letting a board quietly disappear. The warning itself offers Export.
  useEffect(() => {
    const notice = takeSessionNotice();
    if (notice?.kind === "cleared") {
      showToast("Your saved board was cleared after 30 days without a visit. Export a backup to keep one.", WARNING_MS);
    } else if (notice?.kind === "renewed") {
      showToast("Your saved board's expiry date was unreadable, so it was renewed for 30 days.", WARNING_MS);
    } else if (notice?.kind === "expiring") {
      // eslint-disable-next-line react/set-state-in-effect -- a one-shot notice read from storage after mount
      setExpiryNotice(notice);
    }
  }, [showToast]);

  const exportBackup = useCallback(async () => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const { text, templatesOmitted } = await exportBoard();
    downloadJson(text, `gridplace-board-${today}.json`);
    if (templatesOmitted) {
      showToast("Board exported without stats templates — including them would exceed the file size limit.", WARNING_MS);
    }
  }, [exportBoard, showToast]);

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
  // Tidy chip beside the tray offers the one-click, undoable fix.
  // Noticed per (home -> viewport) shape pair for the session: rotating portrait<->landscape
  // repeatedly must not re-toast the same explanation every turn (the Fit chip stays visible
  // while the layout is lost, so the persistent affordance is never the toast).
  const fitNoticedKey = useRef(null);
  const fitPercent = Math.round(shownCoverage * 100);
  useEffect(() => {
    if (!refitLost || mode !== "free" || !arts.length) return;
    const key = `${homeRatio.toFixed(3)}>${viewportRatio.toFixed(3)}`;
    if (fitNoticedKey.current === key) return;
    fitNoticedKey.current = key;
    if (toast) return;   // don't talk over another message (the chip still shows the fix)
    const timer = setTimeout(() => {
      showToast(`This layout fills ${fitPercent}% of this screen's shape. Fit repacks it; Undo brings the old layout back.`, WARNING_MS);
    }, 700);
    return () => clearTimeout(timer);
  }, [refitLost, mode, arts.length, fitPercent, toast, showToast, homeRatio, viewportRatio]);

  // The first real use of a tool ends the teaching state for good. A hint flag that is prefixed, so
  // `wipeSaved()` clears it along with the board.
  const firstRunRef = useLatest(firstRun);
  const firstToolUse = useCallback(() => {
    if (!firstRunRef.current) return;
    firstRunRef.current = false;
    markHintSeen();
    setFirstRun(false);
  }, [firstRunRef]);

  // The panel is shown when opened by hand, or held out by the first-run teaching state — but not
  // on an empty board, where the empty state owns the screen. Only then are its cells in the tab
  // order and the accessibility tree; at rest the handle is the way in. The theme popover replaces it.
  // The undo question and the deleted-art note (useUndoPrompt): owns the asked step, the note
  // timer, and the rail notice derivation for restore/layout/replaced questions.
  const { notice, undoNote, undoHidden, asked, applyUndo, undoLast, closePrompt, confirmPrompt, noteDeleted, clearAsked } = useUndoPrompt({
    undo, undoStep, mode, adoption, dismissAdoption, firstToolUse, showToast, hideToast, chooseMode, arts,
  });

  const toolsShown = !themeOpen && (toolsOpen || (firstRun && arts.length > 0));

  // Panel closing rules + focus return (extracted to useToolsFocus): the panel closes on the
  // handle click, a board press, Esc/Back, a key pressed on the board, or focus leaving it.
  const { closeTools, closePanel } = useToolsFocus({
    toolsOpen, toolsShown, isPanelOpen, handleBtnRef, artsBtnRef, firstToolUse, setToolsOpen, setIsPanelOpen, themeOpen,
  });

  // The handle click toggles the tray; the theme hook's gestures (hold/middle-click) claim the
  // click that follows them via consumeClick, and a click while the popover is open closes it.
  function onHandleClick() {
    if (consumeClick()) return;
    if (themeOpen) { closeThemePopover(); return; }
    if (toolsShown) closeTools();
    else setToolsOpen(true);
  }

  // The P key: toggles the tools panel and nothing else (no hold gesture,
  // no popover) — the dedicated panel key.
  function togglePanelOnly() {
    if (themeOpen) { closeThemePopover(); return; }
    if (toolsShown) closeTools();
    else setToolsOpen(true);
  }

  const highlightTimer = useRef(0);
  const nameTimer = useRef(0);
  const nameCount = useRef(0);
  useEffect(() => () => { clearTimeout(highlightTimer.current); clearTimeout(nameTimer.current); }, []);

  // The rail owns the DOM and the timer; the board only says which art it moved to.
  const flashArtName = useCallback((text) => {
    setNameFlash({ n: ++nameCount.current, text });
    clearTimeout(nameTimer.current);
    nameTimer.current = setTimeout(() => setNameFlash(null), 2200);
  }, []);

  const openUpload = useCallback(() => { firstToolUse(); setIsUploadOpen(true); }, [firstToolUse]);   // steady, so the board isn't redrawn for it

  // While the panel is open, a press on the board closes it. The board is told, so that press doesn't
  // also open an art. (No sheet over the board: that blocked dragging and let a pinch zoom the page.)
  const toolsOpenRef = useLatest(toolsOpen);
  const closeToolsOnPress = useCallback(() => {
    if (!toolsOpenRef.current) return false;
    closeTools();
    return true;
  }, [toolsOpenRef, closeTools]);

  // Only the latest selection may switch the highlight off, so an older timer can't cut it short.
  const selectArt = useCallback((id) => {
    setSelectedArtId(id);
    setHighlightedArtId(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedArtId(null), HIGHLIGHT_MS);
  }, []);

  // The first time a finger long-press shows the resize grips, say what they are for (once ever).
  const gripHint = useCallback(() => {
    if (hasSeenGripHint()) return;
    markGripHintSeen();
    showToast("Corner grips shown — drag a corner to resize this art.", WARNING_MS);
  }, [showToast]);

  // A selected art that leaves the board takes the selection with it (the highlight timer would
  // only fade the outline; the AT selection must not point at a missing option). Derived during
  // render rather than synced by effect: if the art comes back (undo), so does its selection.
  const liveSelectedId = selectedArtId && arts.some((a) => a._id === selectedArtId) ? selectedArtId : null;

  // picking an art in the list also takes you to it
  const pickFromList = useCallback((id) => {
    selectArt(id);
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  }, [selectArt]);

  // pick an arrangement; every visit to the collage is a fresh shuffle
  function chooseMode(next) {
    if (next === mode) return;
    firstToolUse();
    clearAsked();
    if (next === "collage") setSeed((s) => s + 1);
    setMode(next);
    saveMode(next);
  }
  const modeIndex = Math.max(0, MODE_IDS.indexOf(mode));
  const nextMode = MODE_IDS[(modeIndex + 1) % MODE_IDS.length];   // keyboard M only; the panel picks directly

  // The panel stays open after a tool is used; only the handle, Esc/Back, a board press, or the
  // keyboard moving to the board closes it. A mouse click hands the keyboard back to the board,
  // so the arrow keys keep selecting arts instead of stepping through the panel's buttons.
  // Dialogs and the drawer float above the open panel and return focus to its button on close.
  function onToolsClick(e) {
    const button = e.target.closest("button");
    if (!button) return;
    firstToolUse();
    if (e.detail > 0) button.blur();
  }

  // the sorted strip's three segments: pick an order directly (its label is on the segment)
  function chooseSort(next) {
    setSortBy(next);
    saveSort(next);
  }
  // the free strip's action: packs every art tightly again (or fits a layout the screen shape lost)
  function tidyFromChip(e) {
    firstToolUse();
    tidy();
    if (e.detail > 0) e.currentTarget.blur();
  }
  // the collage strip's action: the same fresh shuffle a visit to the collage deals (seed is shown)
  function reshuffleCollage(e) {
    firstToolUse();
    setSeed((s) => s + 1);
    if (e.detail > 0) e.currentTarget.blur();
  }
  // The user finished dragging or resizing: this is a tool use too. Stable identity (deps are
  // themselves stable) so Board's memo survives unrelated BoardPage state changes (toasts et al).
  const commitLayout = useCallback((shown, change) => {
    firstToolUse();
    updateLayout(shown, change);
  }, [firstToolUse, updateLayout]);

  // No question asked: the list offers to bring it back (and so does Ctrl+Z).
  const deleteArt = useCallback((art) => {
    firstToolUse();
    removeArt(art._id, art.name);
    noteDeleted(art.name);
  }, [firstToolUse, removeArt, noteDeleted]);

  // A backup never goes straight onto the board: its arts are listed first, like any other add.
  function handleImport(backup) {
    setImported(backup);
    setIsUploadOpen(true);
    if (backup.warning) showToast(backup.warning, WARNING_MS);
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
    setSelectedArtId(null);
    noteDeleted(name);
  }

  // say what the marks mean at the moment they are switched on
  function toggleChanges() {
    firstToolUse();
    if (!isShowingChanges) {
      const { overBudget } = tracked;
      const left = overBudget.length
        ? ` (not tracked: ${overBudget.length} ${overBudget.length === 1 ? "art" : "arts"} — this board is over this device's memory limit; see My arts)`
        : "";
      showToast(`Shows pixels that changed since you turned Compare on${left}`);
    }
    setIsShowingChanges(!isShowingChanges);
  }

  // ---- keyboard: the whole app can be driven without the panel
  //   N add art   M next arrangement   1-4 pick one   T tidy   C recent changes   L my arts   Ctrl+Z undo
  const keys = useLatest({
    toggleChanges, chooseMode, nextMode, mode, tidy, undoLast, firstToolUse, asked, closeTools, toolsShown,
    theme, pickTheme, cycleMode, beginHold, endHold, onHandleClick, togglePanelOnly, selected: liveSelectedId,
  });
  const spaceHeldRef = useRef(false);   // Space is emulating a handle press (panel click / theme hold)
  useEffect(() => {
    const onKey = (e) => {
      if (!e.key) return;   // some autofill events have no key
      const k = keys.current;
      // Alt+T / Alt+L fast-cycle theme / light-dark-auto without opening any popover.
      // Checked before the broad guard below (which excludes the tray zone), but
      // never while typing or under a modal — the same guards the other shortcuts obey.
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && !k.asked
        && (e.key.toLowerCase() === "t" || e.key.toLowerCase() === "l")
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        if (e.key.toLowerCase() === "t") k.pickTheme(nextTheme(k.theme));
        else k.cycleMode();
        return;
      }
      // P is the dedicated panel key: it only ever toggles the tools panel.
      if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !k.asked
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        k.firstToolUse();
        k.togglePanelOnly();
        return;
      }
      // Space emulates the handle when no art is selected: tap toggles the tools
      // panel, holding (550ms) toggles the theme popover — release goes through
      // onHandleClick, whose consumeClick() swallows the release if the hold fired.
      // With an art selected, Space keeps its grab/drop meaning (board handler below).
      if (e.key === " " && !e.repeat && !k.asked && !k.selected
        && !e.target.closest?.("input, textarea, select, [contenteditable], button, a, [role='button'], .modal, .status-rail, .handle-zone, .panel")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        spaceHeldRef.current = true;
        k.beginHold();
        return;
      }
      // A key pressed on the board takes the panel away first, so a focused or selected art is
      // never hidden behind it (WCAG 2.2 2.4.11); the key itself then acts as usual below.
      if (k.toolsShown && e.target.closest?.(".board")
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) k.closeTools();
      if (e.target.closest?.("input, textarea, select, [contenteditable], .status-rail, .panel, .handle-zone")
        || document.querySelector(".modal-backdrop")) return;
      // a question owns the keyboard: a stray shortcut must not throw the undo question away
      if (k.asked) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); k.undoLast(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // Every branch is a tool use, so the first one ends the teaching state (the panel hides at rest).
      if (key === "n") { e.preventDefault(); k.firstToolUse(); setIsUploadOpen(true); }
      else if (key === "m") { k.firstToolUse(); k.chooseMode(k.nextMode); }
      else if (key === "t" && k.mode === "free") { k.firstToolUse(); k.tidy(); }
      else if (key === "c") k.toggleChanges();   // shows its own message, and ends the teaching state
      else if (key === "l") { k.firstToolUse(); setIsPanelOpen((open) => !open); }
      else if (/^[1-4]$/.test(key)) { k.firstToolUse(); k.chooseMode(MODE_IDS[Number(key) - 1]); }
    };
    const onKeyUp = (e) => {
      if (e.key !== " " || !spaceHeldRef.current) return;
      spaceHeldRef.current = false;
      const k2 = keys.current;
      k2.endHold();
      k2.onHandleClick();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [keys]);

  return (
    <>
      <h1 className="visually-hidden">Gridplace board</h1>
      <main>
      <Board
        arts={arts}
        tree={tree}
        mode={mode}
        sortBy={sortBy}
        ratio={viewportRatio}
        homeRatio={homeRatio}
        seed={seed}
        firstRun={firstRun}
        highlightedId={highlightedArtId}
        selectedId={liveSelectedId}
        tracked={tracked.ids}
        showChanges={isShowingChanges}
        focus={focus}
        focusedArtId={focusedArtId}
        statsEnabled={statsEnabled && !statsArtId}
        onFocusChange={onFocusChange}
        onStatsClick={openStats}
        onSelect={selectArt}
        onCommit={commitLayout}
        onAdd={openUpload}
        onNameFlash={flashArtName}
        onGripsShown={gripHint}
        onBoardPress={closeToolsOnPress}
      />
      </main>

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

      {/* The handle zone: clicking the handle opens the tools panel above it (click only, it
          stays open). Panel and popover are absolute overlays above the handle, so opening
          either never moves the handle or the arts. */}
      <div
        className={`handle-zone${toolsShown ? " shown" : ""}${themeOpen ? " theme-open" : ""}`}
        data-first-run={firstRun ? "" : undefined}
      >
        <button
          ref={handleBtnRef}
          type="button"
          className="handle"
          data-testid="handle"
          aria-label={themeOpen ? "Hide theme menu" : toolsShown ? "Hide tools" : "Show tools"}
          aria-haspopup="dialog"
          aria-controls="tools-panel theme-popover"
          aria-expanded={toolsShown || themeOpen}
          title="Hold or middle-click for themes · Alt+T cycles theme · Alt+L cycles light/dark/auto"
          onClick={onHandleClick}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={cancelHold}
          onPointerCancel={cancelHold}
          onPointerLeave={cancelHold}
          onAuxClick={onHandleAuxClick}
          onContextMenu={(e) => e.preventDefault()}
        ><span className="handle-bars"><span className="handle-bar" aria-hidden="true"><i /></span><GripIcon /></span></button>
        {!themeHintSeen && <span className="handle-hint">Hold handle for theme</span>}
        <ThemePopover
          open={themeOpen}
          theme={theme}
          modeSetting={modeSetting}
          onPickTheme={pickTheme}
          onCycleMode={cycleMode}
          autoFocusModeToggle={themeAutoFocus}
        />
        <HandleTray
          shown={toolsShown}
          artsCount={arts.length}
          isPanelOpen={isPanelOpen}
          modes={trayModes}
          mode={mode}
          refitLost={refitLost}
          fitPercent={fitPercent}
          seed={seed}
          tidyDisabled={arts.length < 2}
          comparing={isShowingChanges}
          undoStep={undoStep}
          undoHidden={undoHidden}
          artsBtnRef={artsBtnRef}
          sortBy={sortBy}
          sortOptions={sortOptions}
          onAdd={openUpload}
          onToggleArts={() => setIsPanelOpen((open) => !open)}
          onChooseMode={chooseMode}
          onChooseSort={chooseSort}
          onTidy={tidyFromChip}
          onReshuffle={reshuffleCollage}
          onCompare={toggleChanges}
          onFiles={() => setIsDataOpen(true)}
          onUndo={undoLast}
          onToolsClick={onToolsClick}
        />
      </div>

      <MyArtsPanel
        open={isPanelOpen}
        arts={arts}
        selectedId={liveSelectedId}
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
          home={home}
          homeRatio={homeRatio}
          imported={imported?.arts}
          onClose={closeUpload}
          onSave={(entries) => {
            firstToolUse();
            const result = addArts(entries.map((e) => e.art), imported, entries.map((e) => e.snapSource ?? null));
            // Snap committed arts' templates in the background (sequential queue);
            // import success never waits on it.
            if (result?.arts?.length) {
              import("../services/captureSnap.js")
                .then((m) => {
                  result.arts.forEach((art, i) => {
                    if (result.snapSources?.[i]) void m.enqueueSnap(art, result.snapSources[i]);
                  });
                })
                .catch(() => {});
            }
            // Restore snapped templates carried by a backup file (matched by
            // geometry to committed or pre-existing arts), in the background.
            if (imported?.statsTemplates?.length) {
              const entries = imported.statsTemplates;
              Promise.all([import("../services/statsTransfer.js"), import("../services/snappedStore.js")])
                .then(async ([transfer, store]) => {
                  const decoded = await transfer.decodeStatsTemplates(entries);
                  const pool = [...(result?.arts ?? []), ...arts];
                  for (const { geometry, snapped } of decoded) {
                    const art = pool.find((a) =>
                      a.tx === geometry.tx && a.ty === geometry.ty && a.px === geometry.px && a.py === geometry.py &&
                      a.width === geometry.width && a.height === geometry.height);
                    if (art) await store.putSnapped(art, snapped);
                  }
                })
                .catch(() => {});
            }
            return result;
          }}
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

      {statsArt && (
        <Suspense fallback={null}>
          <ArtStatsPanel art={statsArt} onClose={closeStats} />
        </Suspense>
      )}

      {isDataOpen && (
        <DataModal onClose={() => setIsDataOpen(false)} onExport={exportBackup} onImport={handleImport} />
      )}
    </>
  );
}
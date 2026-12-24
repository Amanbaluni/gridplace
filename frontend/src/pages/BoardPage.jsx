import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useToolsFocus } from "../hooks/useToolsFocus.js";
import { useUndoPrompt } from "../hooks/useUndoPrompt.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import { useLatest } from "../hooks/useLatest.js";
import { useKeyboardInset } from "../hooks/useKeyboardInset.js";
import { useToast } from "../hooks/useToast.js";
import { useTheme } from "../hooks/useTheme.js";
import { PALETTES } from "../theme/themeStore.js";
import Board from "../components/Board.jsx";
import Sidebar from "../components/shell/Sidebar.jsx";
import BoardToolbar from "../components/shell/BoardToolbar.jsx";
import { useActivityLog } from "../hooks/useActivityLog.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import { boardMemory, formatMemory } from "../board/model/memory.js";
import WplaceLogo from "../components/WplaceLogo.jsx";
import InspectorPanel from "../components/shell/InspectorPanel.jsx";
import { useStatsSummaries } from "../services/statsSummary.js";
import { cn } from "../lib/utils.js";
import CommandPalette from "../components/shell/CommandPalette.jsx";
import ShortcutsDialog from "../components/shell/ShortcutsDialog.jsx";
import ArtContextMenu from "../components/shell/ArtContextMenu.jsx";
import {
  Clock, Dices, Diff, FolderOpen, Keyboard, Layers, LayoutGrid, Minimize2, Monitor, Moon, MoreHorizontal, Move,
  Palette, PanelBottom, Plus, Scan, Sparkles, Sun, SunMoon, Trash2, TriangleAlert, Undo2, Upload, X,
} from "lucide-react";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
import Toast from "../components/Toast.jsx";
import UploadModal from "../components/UploadModal.jsx";
import DataModal from "../components/DataModal.jsx";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import { keepAlive, loadMode, saveMode, loadSort, saveSort, takeSessionNotice, takeLoadReport,
  getSaveState, subscribeSaveState, retrySave, restoreSavedBoard, discardQuarantine, releaseExcluded,
  hasSeenHint, markHintSeen, hasSeenGripHint, markGripHintSeen } from "../services/persistence.js";
import { downloadJson } from "../services/boardFile.js";
import QuarantineDialog from "../components/QuarantineDialog.jsx";
import ExcludedArtsDialog from "../components/ExcludedArtsDialog.jsx";
import { MODE_IDS } from "../board/model/layout/arrangements.js";
import { pickTracked } from "../utils/changeTracker.js";
import { statsEnabled } from "../services/artStatsConfig.js";

// The board has no dismissible tray in the new shell: a press never needs
// swallowing. Stable identity so Board's memo survives unrelated re-renders.
const NO_BOARD_PRESS = () => false;
const EMPTY_SET = new Set();

// Stats counting lives in services/statsScheduler.js, dynamically imported
// below so the snap/compute code stays out of the main bundle.

const HIGHLIGHT_MS = 1100;   // how long the accent outline of a picked art stays before it fades
const WARNING_MS = 9000;     // a warning the user has to act on stays longer

export default function BoardPage() {
  const boardAreaRef = useRef(null);
  const viewportRatio = useViewportRatio(boardAreaRef);
  const { toast, showToast, hideToast, showSticky, clearSticky, pauseToast, resumeToast, runToastAction } = useToast();
  // Save failures surface as a sticky toast driven by saveState (effect after
  // exportBackup below); this callback stays a seamless no-op for useBoard,
  // whose subscription updates saveState from the same source.
  const warnSaveFailed = useCallback(() => {}, []);
  const { arts, tree, home, addArts, removeArt, removeAll, updateLayout, tidy, undo, undoStep, homeRatio, exportBoard,
    saveNow, shownCoverage, refitLost, adoption, dismissAdoption } = useBoard(viewportRatio, warnSaveFailed);
  const tracked = useMemo(() => pickTracked(arts), [arts]);   // the arts whose changes can be shown
  const activity = useActivityLog();
  const { summaryForArt } = useStatsSummaries();
  // Stats scheduler (dynamically imported, like the snap/compute code it pulls
  // in, to keep it out of the main bundle): owns background computes, ETag hash
  // polls and the numeric changed set. BoardPage only wires its completion
  // callback (activity log + manual-refresh toast) and feeds it arts/tracked.
  const statsSchedRef = useRef(null);
  const [schedState, setSchedState] = useState(null);
  const [schedReady, setSchedReady] = useState(false);
  useEffect(() => {
    let alive = true;
    let unsubscribe = null;
    import("../services/statsScheduler.js").then((m) => {
      if (!alive) return;
      m.configureStatsScheduler((art, result, reason, notModified) => {
        if (reason !== "manual" && reason !== "select") return;
        if (!notModified && result) activity.recordCheck(art._id, art.name, result.percent);
        if (reason === "manual" && result) {
          showToast(`${art.name} checked · ${Math.round(result.percent)}% complete`);
        }
      });
      m.startStatsScheduler();
      statsSchedRef.current = m;
      setSchedReady(true);
      setSchedState(m.getStatsSchedulerSnapshot());
      unsubscribe = m.subscribeStatsScheduler(() => setSchedState(m.getStatsSchedulerSnapshot()));
    }).catch(() => { /* stats stay with whatever summaries already exist */ });
    return () => { alive = false; unsubscribe?.(); };
    // activity.recordCheck is stable (useCallback in useActivityLog); re-running
    // the loader for it would only re-import the cached module.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity.recordCheck, showToast]);
  useEffect(() => { if (schedReady) statsSchedRef.current?.setSchedulerArts(arts); }, [arts, schedReady]);
  useEffect(() => { if (schedReady) statsSchedRef.current?.setSchedulerTracked(tracked.ids); }, [tracked.ids, schedReady]);
  const ensureStats = useCallback((art) => { void statsSchedRef.current?.ensureStats(art); }, []);
  const forceStats = useCallback((art) => { void statsSchedRef.current?.forceStats(art); }, []);
  const useStaleStats = useCallback((art) => { void statsSchedRef.current?.useStaleStats(art); }, []);
  const captureTemplate = useCallback((art, file) => statsSchedRef.current?.captureTemplateForArt(art, file) ?? Promise.resolve(null), []);
  const storageSummary = useMemo(() => {
    const m = boardMemory(arts, undefined, tracked.ids);
    return {
      usedText: formatMemory(m.usedBytes), capText: formatMemory(m.limit),
      tone: m.tone, pct: m.percent ?? 0,
      usedBytes: Math.min(m.usedBytes, m.limit), limitBytes: m.limit,
      note: m.overBytes > 0 ? `${formatMemory(m.overBytes)} over the limit` : m.freeBytes > 0 ? `${formatMemory(m.freeBytes)} free · ${m.state}` : m.state,
    };
  }, [arts, tracked.ids]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeMobileDrawer = useCallback(() => setDrawerOpen(false), []);
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia("(max-width: 920px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 920px)");
    const on = (e) => setIsNarrow(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  useEffect(() => { if (!isNarrow) setDrawerOpen(false); }, [isNarrow]);
  const [windowFocus, setWindowFocus] = useState(false);
  const windowFocusRef = useRef(false);
  const [pillVisible, setPillVisible] = useState(false);
  const pillTimer = useRef(0);
  const exitFitTimer = useRef(0);
  const prevWindowFocus = useRef(false);
  useEffect(() => {
    windowFocusRef.current = windowFocus;
    document.documentElement.classList.toggle("focus-mode", windowFocus);
    // Focus follows the toggle: entering focus mode lands on the exit pill (the toolbar
    // holding the Expand button is display:none, which would drop focus to <body>);
    // leaving returns it to the Expand button.
    const was = prevWindowFocus.current;
    prevWindowFocus.current = windowFocus;
    if (was === windowFocus) return undefined;
    const raf = requestAnimationFrame(() => {
      const target = windowFocus
        ? document.querySelector(".focus-exit")
        : document.querySelector('[aria-label="Expand board to window"]');
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [windowFocus]);
  useEffect(() => () => { clearTimeout(exitFitTimer.current); clearTimeout(pillTimer.current); }, []);
  const revealPill = useCallback(() => {
    setPillVisible(true);
    clearTimeout(pillTimer.current);
    pillTimer.current = setTimeout(() => setPillVisible(false), 2600);
  }, []);
  useEffect(() => {
    if (!windowFocus) { setPillVisible(false); return; }
    revealPill();
    return () => clearTimeout(pillTimer.current);
  }, [windowFocus, revealPill]);
  const handleBtnRef = useRef(null);   // legacy focus-return anchor for useToolsFocus (no element in the new shell)
  const artsBtnRef = useRef(null);     // the app bar's Arts button (drawer close returns focus here)
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [imported, setImported] = useState(null);       // a backup whose arts are being picked: { arts, layout, ratio, statsTemplates? }
  const [isClearing, setIsClearing] = useState(false);  // asking about "delete all"
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [dockVisible, setDockVisible] = useState(true); // P toggles the arrangement dock
  const [paletteOpen, setPaletteOpen] = useState(false);       // Ctrl/Cmd+K command palette
  const [shortcutsOpen, setShortcutsOpen] = useState(false);   // ? shortcuts dialog
  const [ctxMenu, setCtxMenu] = useState(null);                // art context menu { id, x, y }
  const [dropActive, setDropActive] = useState(false);         // window-level file drag overlay
  const [droppedFiles, setDroppedFiles] = useState(null);      // files dropped/pasted anywhere -> Upload dialog
  const { modeSetting, setModeSetting, cycleMode, theme, setTheme, palette, setPalette, cyclePalette } = useTheme();
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  // Arts whose pixels changed since their last stats check, from the scheduler's
  // Worker ETag polls (the blend tracker cannot report this — tainted canvases).
  // Always known for tracked arts, independent of whether Compare is showing.
  const changedIds = schedState?.changedIds ?? EMPTY_SET;
  const artsRef = useLatest(arts);
  const changedRecordedRef = useRef(false);
  const activityRef = useLatest(activity);
  useEffect(() => {
    if (!changedIds.size) { changedRecordedRef.current = false; return undefined; }
    if (changedRecordedRef.current) return undefined;
    const t = setTimeout(() => {
      if (changedRecordedRef.current) return;
      changedRecordedRef.current = true;
      activityRef.current.recordChanged(artsRef.current.filter((a) => changedIds.has(a._id)).map((a) => a.name));
    }, 1200);
    return () => clearTimeout(t);
  }, [changedIds, artsRef, activityRef]);
  const [firstRun, setFirstRun] = useState(() => !hasSeenHint());   // the panel (with arts) and the empty state teach once
  const [highlightedArtId, setHighlightedArtId] = useState(null);
  // The persistent selection behind the AT attributes (aria-selected/activedescendant): set on
  // every pick, never timer-cleared — only the visible outline (highlightedArtId) fades.
  const [selectedArtId, setSelectedArtId] = useState(null);
  const [mode, setMode] = useState(loadMode);
  const [sortBy, setSortBy] = useState(loadSort);
  const [seed, setSeed] = useState(1);      // which random collage
  const [focus, setFocus] = useState(null);  // asks the board to zoom to an art: { id, n }
  useEffect(() => { if (windowFocus) setFocus((f) => ({ id: null, n: (f?.n || 0) + 1 })); }, [windowFocus]);
  // Exit: panels grow back over 450ms around the (clipped, docked) board;
  // a corrective whole-board fit at 480ms lands the final transform once the
  // post-expansion geometry is known — the board never paints over panels
  // because the docked layout clips it to the board area throughout.
  const exitWindowFocus = useCallback(() => {
    setWindowFocus(false);
    clearTimeout(exitFitTimer.current);
    exitFitTimer.current = setTimeout(() => setFocus((f) => ({ id: null, n: (f?.n || 0) + 1 })), 480);
  }, []);
  const handleFocusWheelOut = useCallback(() => {
    if (!windowFocusRef.current) return false;
    exitWindowFocus();
    return true;
  }, [exitWindowFocus]);
  const handleDoubleClickEmpty = handleFocusWheelOut;
  useBackLayer(windowFocus, exitWindowFocus);
  const toggleWindowFocus = useCallback(() => {
    closeMobileDrawer();
    if (windowFocusRef.current) exitWindowFocus();
    else setWindowFocus(true);
  }, [closeMobileDrawer, exitWindowFocus]);
  // The load report is produced while useBoard reads the saved board (before this render finishes).
  const [loadReport] = useState(takeLoadReport);
  const [excluded, setExcluded] = useState(() => (loadReport.excluded.length ? loadReport.excluded : null));
  const [quarantine, setQuarantine] = useState(() => loadReport.quarantine);
  const [recoveryError, setRecoveryError] = useState("");
  const [expiryNotice, setExpiryNotice] = useState(null);
  const saveState = useSyncExternalStore(subscribeSaveState, getSaveState, getSaveState);

  // keeps the 30-day storage deadline moving for as long as the page stays open
  useEffect(() => keepAlive(), []);

  // Stats plumbing (dynamic imports keep it out of the main bundle): register
  // the IndexedDB wipe hook once, and prune orphaned snapped templates once
  // the loaded board is known.
  const statsStoreReady = useRef(false);
  useEffect(() => {
    // Register the wipe hook even on an empty board (the post-expiry state): gating on
    // arts.length meant the hook never registered exactly when the startup wipe fired.
    if (statsStoreReady.current) return undefined;
    let cancelled = false;
    import("../services/snappedStore.js")
      .then((m) => {
        if (cancelled) return null;
        m.hookSnappedWipe();
        statsStoreReady.current = true;
        return arts.length ? m.pruneSnapped(arts) : null;
      })
      .catch(() => { /* leave the guard unset so a later arts change retries */ });
    return () => { cancelled = true; };
  }, [arts]);

  const [mobileStatsOpen, setMobileStatsOpen] = useState(false);
  const closeMobileStats = useCallback(() => setMobileStatsOpen(false), []);
  useBackLayer(drawerOpen, closeMobileDrawer);
  useBackLayer(mobileStatsOpen, closeMobileStats);
  // Drawer focus: move into the drawer on open, trap Tab there (the board behind the backdrop
  // is inert), and return focus to the logo chip on close.
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const drawer = document.getElementById("sidebar");
    const chip = document.getElementById("mobileMenuBtn");
    const inerted = [document.querySelector(".shell-maincol"), document.querySelector(".mobile-topbar")].filter(Boolean);
    inerted.forEach((el) => { el.inert = true; });
    drawer?.querySelector(".side-close")?.focus({ preventScroll: true });
    const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
    const onKey = (e) => {
      if (e.key !== "Tab" || !drawer) return;
      const controls = [...drawer.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      if (!controls.length) { e.preventDefault(); return; }
      const first = controls[0], last = controls[controls.length - 1], active = document.activeElement;
      if (!drawer.contains(active) || (e.shiftKey && (active === first || active === drawer)) || (!e.shiftKey && active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      inerted.forEach((el) => { el.inert = false; });
      if (chip && document.contains(chip)) chip.focus({ preventScroll: true });
    };
  }, [drawerOpen]);
  // Stats sheet focus: into the sheet on open, back to Statistics (or the logo chip when the
  // drawer is closed and Statistics is not visible) on close.
  useEffect(() => {
    if (!mobileStatsOpen || !isNarrow) return undefined;
    document.querySelector(".stats-sheet .stats-close")?.focus({ preventScroll: true });
    return () => {
      const navStats = document.getElementById("navStats");
      const target = navStats && navStats.getClientRects().length > 0 ? navStats : document.getElementById("mobileMenuBtn");
      target?.focus({ preventScroll: true });
    };
  }, [mobileStatsOpen, isNarrow]);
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

  // Sticky toasts for the two conditions that must not be missed (prototype
  // toast surface, priority queue inside useToast): a board that cannot be
  // saved, and a board close to expiry. Both clear themselves when their
  // condition resolves; expiry is additionally dismissible.
  useEffect(() => {
    if (saveState.ok || quarantine) { clearSticky("save"); return; }
    const unavailable = saveState.reason === "unavailable";
    showSticky("save", {
      text: unavailable
        ? "This browser won't let gridplace save your board. Export a backup to keep it."
        : "Not saved. This board won't survive a reload.",
      icon: TriangleAlert,
      tone: "danger",
      actionLabel: saveState.pending ? "Retry" : "Export",
      onAction: saveState.pending ? () => retrySave() : () => { void exportBackup(); },
    });
  }, [saveState, quarantine, showSticky, clearSticky, exportBackup]);

  useEffect(() => {
    if (!expiryNotice || !saveState.ok) { clearSticky("expiry"); return; }
    showSticky("expiry", {
      text: `This board is cleared in ${expiryNotice.days} day${expiryNotice.days === 1 ? "" : "s"} without a visit. Export a backup to keep it.`,
      icon: Clock,
      tone: "warn",
      actionLabel: "Export",
      onAction: () => { void exportBackup(); },
      onDismiss: () => setExpiryNotice(null),
    });
  }, [expiryNotice, saveState.ok, showSticky, clearSticky, exportBackup]);

  // Worker contract skew: the deployed stats Worker doesn't speak this client's protocol
  // (frontend deployed ahead of the Worker). Hash polls back off silently in the scheduler;
  // this makes the cause visible until a redeploy clears it. Dismissible like expiry.
  const [workerNoticeDismissed, setWorkerNoticeDismissed] = useState(false);
  useEffect(() => {
    if (!schedState?.workerStale || workerNoticeDismissed) { clearSticky("worker"); return; }
    showSticky("worker", {
      text: "Stats worker is outdated — tile change checks are paused until it is redeployed.",
      icon: TriangleAlert,
      tone: "warn",
      onDismiss: () => setWorkerNoticeDismissed(true),
    });
  }, [schedState?.workerStale, workerNoticeDismissed, showSticky, clearSticky]);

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

  // Drop files (or paste them) anywhere on the window to add art (plan §4.4.1).
  // While the Upload dialog is open its own dropzone owns the drop.
  useEffect(() => {
    let counter = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    const openWithFiles = (files) => {
      if (!files?.length) return;
      firstToolUse();
      setDroppedFiles([...files]);
      setIsUploadOpen(true);
    };
    const onDragEnter = (e) => { if (!hasFiles(e) || isUploadOpen) return; e.preventDefault(); counter++; setDropActive(true); };
    const onDragOver = (e) => { if (hasFiles(e) && !isUploadOpen) e.preventDefault(); };
    const onDragLeave = (e) => {
      if (!hasFiles(e)) return;
      counter = Math.max(0, counter - 1);
      if (!counter) setDropActive(false);
    };
    const onDrop = (e) => {
      if (!hasFiles(e) || isUploadOpen) return;
      e.preventDefault();
      counter = 0;
      setDropActive(false);
      openWithFiles(e.dataTransfer.files);
    };
    const onPaste = (e) => {
      const files = e.clipboardData?.files;
      if (!files?.length || isUploadOpen) return;
      if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
      openWithFiles(files);
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [firstToolUse, isUploadOpen]);

  // The panel is shown when opened by hand, or held out by the first-run teaching state — but not
  // on an empty board, where the empty state owns the screen. Only then are its cells in the tab
  // order and the accessibility tree; at rest the handle is the way in. The theme popover replaces it.
  // The undo question and the deleted-art note (useUndoPrompt): owns the asked step
  // and derives the sticky prompt toast for restore/layout/replaced questions.
  const { promptToast, undoHidden, asked, undoLast, noteDeleted, clearAsked } = useUndoPrompt({
    undo, undoStep, mode, adoption, dismissAdoption, firstToolUse, showToast, hideToast, chooseMode, arts,
  });
  useEffect(() => {
    if (promptToast) showSticky("prompt", promptToast);
    else clearSticky("prompt");
  }, [promptToast, showSticky, clearSticky]);

  // The new shell has no dismissible tools panel: useToolsFocus is retained
  // only for the My Arts drawer's close + focus return (toolsOpen/toolsShown
  // stay false, so its panel rules stay inert).
  const { closePanel } = useToolsFocus({
    toolsOpen: false, toolsShown: false, isPanelOpen, handleBtnRef, artsBtnRef,
    firstToolUse, setToolsOpen: () => {}, setIsPanelOpen, themeOpen: false,
  });

  // The P key toggles the arrangement dock (the old panel key, re-pointed).
  function togglePanelOnly() {
    setDockVisible((v) => !v);
  }

  const highlightTimer = useRef(0);
  useEffect(() => () => { clearTimeout(highlightTimer.current); }, []);

  // Board announcements (selected art name, keyboard-grab instructions) go to an
  // always-mounted polite live region rendered below — the visual name plate
  // retired with the status slot, the SR channel it fed remains.
  const [announce, setAnnounce] = useState("");
  const announceArt = useCallback((text) => setAnnounce(text), []);

  const openUpload = useCallback(() => { firstToolUse(); setIsUploadOpen(true); }, [firstToolUse]);   // steady, so the board isn't redrawn for it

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

  // picking an art in the list also takes you to it, with the prototype's
  // expanding ring flash on the tile (list/activity/overview jumps only —
  // keyboard Tab selection just outlines, no flash).
  const flashCount = useRef(0);
  const [tileFlash, setTileFlash] = useState(null);   // { id, n }
  const pickFromList = useCallback((id) => {
    selectArt(id);
    setTileFlash({ id, n: ++flashCount.current });
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  }, [selectArt]);

  // Fit the whole board (brand home, key 0, palette): a null-id focus asks Board for WHOLE_BOARD.
  const fitBoard = useCallback(() => setFocus((f) => ({ id: null, n: (f?.n ?? 0) + 1 })), []);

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

  // the grid strip's three sort segments: pick an order directly (its label is on the segment)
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
    setDroppedFiles(null);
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

  // Compare is display-only now: the changed set is always known (ETag polls),
  // so switching on can say exactly how much is highlighted.
  function toggleChanges() {
    firstToolUse();
    if (!isShowingChanges) {
      const { overBudget } = tracked;
      const left = overBudget.length
        ? ` (${overBudget.length} not tracked — over this device's memory limit; see My arts)`
        : "";
      const n = changedIds.size;
      showToast(n ? `${n} changed art${n === 1 ? "" : "s"} highlighted${left}` : `Compare is on · no changes found${left}`);
    }
    setIsShowingChanges(!isShowingChanges);
  }

  // ---- keyboard: the whole app can be driven without the panel
  //   N add art   M next arrangement   1-4 pick one   T tidy   C recent changes   L my arts   Ctrl+Z undo
  const keys = useLatest({
    toggleChanges, chooseMode, nextMode, mode, tidy, undoLast, firstToolUse, asked, toggleWindowFocus,
    cycleMode, cyclePalette, togglePanelOnly, fitBoard,
  });
  useEffect(() => {
    const onKey = (e) => {
      if (!e.key) return;   // some autofill events have no key
      const k = keys.current;
      // Alt+L fast-cycles light/dark/auto; Alt+T fast-cycles the palette.
      // Never while typing or under a modal — the guards the other shortcuts obey.
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && !k.asked
        && (e.key.toLowerCase() === "l" || e.key.toLowerCase() === "t")
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        if (e.key.toLowerCase() === "l") k.cycleMode();
        else k.cyclePalette();
        return;
      }
      // Ctrl/Cmd+K opens the command palette; ? opens the shortcuts dialog.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !e.repeat
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        k.firstToolUse();
        setPaletteOpen(true);
        return;
      }
      if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !k.asked
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // P toggles the arrangement dock.
      if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !k.asked
        && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector(".modal-backdrop")) {
        e.preventDefault();
        k.firstToolUse();
        k.togglePanelOnly();
        return;
      }
      if (e.target.closest?.("input, textarea, select, [contenteditable], .status-rail, [data-testid='my-arts-panel'], aside, [data-testid='dock']")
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
      else if (key === "f") { e.preventDefault(); k.toggleWindowFocus(); }
      else if (/^[1-3]$/.test(key)) { k.firstToolUse(); k.chooseMode(MODE_IDS[Number(key) - 1]); }
      else if (key === "0") { k.firstToolUse(); k.fitBoard(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [keys]);

  // Command palette manifest (§4.4.2): same callbacks the buttons use.
  const MODE_CMD_ICONS = { free: Move, grid: LayoutGrid, collage: Dices };
  const commands = [
    { id: "add", label: "Add art", group: "Board", shortcut: "N", icon: Plus, run: openUpload },
    { id: "arts", label: "My arts", group: "Board", shortcut: "L", icon: Layers, isOn: isPanelOpen, run: () => { firstToolUse(); setIsPanelOpen((o) => !o); } },
    { id: "undo", label: undoStep ? `Undo ${undoStep.label}` : "Undo", group: "Board", shortcut: "Ctrl+Z", icon: Undo2, disabled: !undoStep, run: undoLast },
    { id: "compare", label: `Compare recent changes: ${isShowingChanges ? "on" : "off"}`, group: "View", shortcut: "C", icon: Diff, isOn: isShowingChanges, run: toggleChanges },
    { id: "delete-all", label: "Delete all arts", group: "Board", icon: Trash2, disabled: !arts.length, run: () => { firstToolUse(); setIsPanelOpen(true); setIsClearing(true); } },
    ...MODE_IDS.map((id) => ({
      id: `mode-${id}`,
      label: `Arrangement: ${id[0].toUpperCase()}${id.slice(1)}`,
      group: "Layout",
      shortcut: String(MODE_IDS.indexOf(id) + 1),
      icon: MODE_CMD_ICONS[id],
      isOn: mode === id,
      run: () => chooseMode(id),
    })),
    { id: "tidy", label: refitLost ? "Fit layout to screen" : "Tidy layout", group: "Layout", shortcut: "T", icon: Sparkles, disabled: mode !== "free" || arts.length < 2, run: () => tidyFromChip({ detail: 0, currentTarget: document.activeElement }) },
    { id: "reshuffle", label: "Reshuffle collage", group: "Layout", icon: Dices, disabled: mode !== "collage", run: () => reshuffleCollage({ detail: 0, currentTarget: document.activeElement }) },
    { id: "fit", label: "Fit board to screen", group: "Layout", shortcut: "0", icon: Scan, run: fitBoard },
    { id: "appearance", label: "Cycle light / dark / auto", group: "Appearance & data", shortcut: "Alt+L", icon: SunMoon, run: cycleMode },
    { id: "mode-light", label: "Use light appearance", group: "Appearance & data", icon: Sun, isOn: modeSetting === "light", run: () => setModeSetting("light") },
    { id: "mode-auto", label: "Use auto appearance", group: "Appearance & data", icon: Monitor, isOn: modeSetting === "auto", run: () => setModeSetting("auto") },
    { id: "mode-dark", label: "Use dark appearance", group: "Appearance & data", icon: Moon, isOn: modeSetting === "dark", run: () => setModeSetting("dark") },
    { id: "theme-paper", label: "Theme · Paper", group: "Appearance & data", icon: Palette, isOn: theme === "paper", run: () => setTheme("paper") },
    { id: "theme-retri-crt", label: "Theme · Retri CRT", group: "Appearance & data", icon: Palette, isOn: theme === "retri-crt", run: () => setTheme("retri-crt") },
    { id: "theme-wplace", label: "Theme · Wplace", group: "Appearance & data", icon: Palette, isOn: theme === "wplace", run: () => setTheme("wplace") },
    ...PALETTES.filter((p) => p.theme === theme).map((p) => ({ id: `palette-${p.id}`, label: `Palette · ${p.label}`, group: "Appearance & data", icon: Palette, isOn: palette === p.id, run: () => setPalette(p.id) })),
    { id: "export", label: "Export board", group: "Appearance & data", icon: FolderOpen, run: () => { firstToolUse(); void exportBackup(); } },
    { id: "import", label: "Import backup", group: "Appearance & data", icon: FolderOpen, run: () => { firstToolUse(); setIsDataOpen(true); } },
    { id: "focus", label: "Expand board to window", group: "View", shortcut: "F", icon: Minimize2, isOn: windowFocus, run: toggleWindowFocus },
    { id: "dock", label: `${dockVisible ? "Hide" : "Show"} layout controls`, group: "View", shortcut: "P", icon: PanelBottom, isOn: !dockVisible, run: togglePanelOnly },
    { id: "shortcuts", label: "Keyboard shortcuts", group: "View", shortcut: "?", icon: Keyboard, run: () => setShortcutsOpen(true) },
    ...arts.map((a) => ({
      id: `goto-${a._id}`,
      label: `Go to art: ${a.name}`,
      group: "Go to art",
      icon: Layers,
      run: () => pickFromList(a._id),
    })),
  ];
  const ctxArt = ctxMenu ? arts.find((a) => a._id === ctxMenu.id) ?? null : null;
  const selectedArt = arts.find((a) => a._id === liveSelectedId) ?? null;

  // Inspector ⋯: the same context menu as right-click, anchored under the head button.
  function openInspectorMenu(e) {
    if (!liveSelectedId) { showToast("Select an art on the board first"); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setCtxMenu({ id: liveSelectedId, x: Math.round(r.right - 224), y: Math.round(r.bottom + 6), fromInspector: true });
  }

  return (
    <>
      <h1 className="visually-hidden">Gridplace board</h1>
      <div className="mobile-topbar">
        <button type="button" className="top-brand mobile-menu-btn" id="mobileMenuBtn" aria-label="Open navigation panel" aria-expanded={drawerOpen} aria-controls="sidebar" onClick={() => setDrawerOpen((v) => !v)}>
          <span className="logo-mark" aria-hidden="true"><WplaceLogo className="block h-full w-full object-cover" /></span>
          <span className="brand-name">Gridplace</span>
        </button>
      </div>
      <div className={cn("drawer-backdrop", drawerOpen && "show")} id="drawerBackdrop" aria-hidden="true" onClick={() => setDrawerOpen(false)} />
      <div className="shell-root">
        <Sidebar
          drawerOpen={drawerOpen}
          onCloseDrawer={closeMobileDrawer}
          artsCount={arts.length}
          comparing={isShowingChanges}
          changedCount={changedIds.size}
          isPanelOpen={isPanelOpen}
          activityEntries={activity.entries}
          freshId={activity.freshId}
          onActivityJump={(id) => { closeMobileDrawer(); pickFromList(id); }}
          storage={storageSummary}
          modeSetting={modeSetting}
          onModeChange={setModeSetting}
          theme={theme}
          onThemeChange={setTheme}
          palette={palette}
          onPaletteChange={setPalette}
          onSearch={() => setPaletteOpen(true)}
          onToggleArts={() => { closeMobileDrawer(); setIsPanelOpen((open) => !open); }}
          onToggleCompare={toggleChanges}
          onFiles={() => { closeMobileDrawer(); setIsDataOpen(true); }}
          onStats={() => { closeMobileDrawer(); setMobileStatsOpen(true); }}
          onBrandHome={fitBoard}
          onToolsClick={onToolsClick}
          artsBtnRef={artsBtnRef}
        />
        <div className="shell-maincol">
          {dockVisible && (
            <BoardToolbar
              mode={mode}
              onChooseMode={chooseMode}
              sortBy={sortBy}
              onChooseSort={chooseSort}
              refitLost={refitLost}
              fitPercent={fitPercent}
              seed={seed}
              tidyDisabled={arts.length < 2}
              onTidy={tidyFromChip}
              onReshuffle={reshuffleCollage}
              onToolsClick={onToolsClick}
              undoStep={undoStep}
              undoHidden={undoHidden}
              onUndo={undoLast}
              windowFocusActive={windowFocus}
              onToggleWindowFocus={toggleWindowFocus}
              onAdd={openUpload}
            />
          )}
          <main ref={boardAreaRef} className="shell-boardarea" onPointerMove={windowFocus ? revealPill : undefined}>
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
              changedIds={changedIds}
              flash={tileFlash}
              onSelect={selectArt}
              onCommit={commitLayout}
              onAdd={openUpload}
              onNameFlash={announceArt}
              onGripsShown={gripHint}
              onBoardPress={NO_BOARD_PRESS}
              onArtContextMenu={(id, x, y) => setCtxMenu({ id, x, y })}
              onFocusWheelOut={handleFocusWheelOut}
              onDoubleClickEmpty={handleDoubleClickEmpty}
            />
          </main>
        </div>
        <aside className="shell-inspector" aria-label="Inspector">
          <div className="insp-inner">
            {!isNarrow && (
              <>
                <div className="inspector-head">
                  <button type="button" className="icon-btn sm" aria-label="Art actions" title="Art actions" aria-haspopup="menu" aria-expanded={Boolean(ctxMenu?.fromInspector)} onClick={openInspectorMenu}>
                    <MoreHorizontal className="ic" />
                  </button>
                </div>
                <InspectorPanel
                arts={arts}
                selectedArt={selectedArt}
                summaryForArt={summaryForArt}
                trackedIds={changedIds}
                comparing={isShowingChanges}
                onPickArt={pickFromList}
                onToggleCompare={toggleChanges}
                activityEntries={activity.entries}
                freshId={activity.freshId}
                onActivityJump={pickFromList}
                variant="panel"
                schedState={schedState}
                onEnsureStats={ensureStats}
                onForceStats={forceStats}
                onCaptureTemplate={captureTemplate}
                onUseStaleStats={useStaleStats}
                onCopyHex={(hex, ok) => showToast(ok ? `Copied ${hex}` : `Couldn't copy ${hex} — copy it manually`, { duration: 2200 })}
                />
              </>
            )}
          </div>
        </aside>
      </div>
      {isNarrow && mobileStatsOpen && (
        <div className="stats-sheet" role="dialog" aria-modal="false" aria-label="Statistics">
          <div className="sheet-grip" aria-hidden="true" />
          <button type="button" className="icon-btn sm stats-close" aria-label="Close statistics" onClick={closeMobileStats}>
            <X className="ic" />
          </button>
          <InspectorPanel
            arts={arts}
            selectedArt={selectedArt}
            summaryForArt={summaryForArt}
            trackedIds={changedIds}
            comparing={isShowingChanges}
            onPickArt={(id) => { closeMobileStats(); pickFromList(id); }}
            onToggleCompare={toggleChanges}
            activityEntries={activity.entries}
            freshId={activity.freshId}
            onActivityJump={(id) => { closeMobileStats(); pickFromList(id); }}
            variant="sheet"
            schedState={schedState}
            onEnsureStats={ensureStats}
            onForceStats={forceStats}
            onCaptureTemplate={captureTemplate}
            onUseStaleStats={useStaleStats}
          />
        </div>
      )}
      <button
        type="button"
        className={cn("focus-exit", pillVisible && "show")}
        hidden={!windowFocus}
        aria-label="Exit expanded board"
        onClick={exitWindowFocus}
      >
        <Minimize2 className="ic" /> Exit focus
      </button>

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

      {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {ctxArt && (
        <ArtContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          artName={ctxArt.name}
          canStats={statsEnabled}
          onZoom={() => pickFromList(ctxArt._id)}
          onStats={() => pickFromList(ctxArt._id)}
          onDelete={() => deleteArt(ctxArt)}
          onClose={() => setCtxMenu(null)}
        />
      )}
      {dropActive && !isUploadOpen && (
        <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center bg-bg/70" aria-hidden="true">
          <div className="grid justify-items-center gap-2 rounded-card border-2 border-dashed border-accent bg-surface px-10 py-8 text-ink shadow-panel">
            <Upload className="size-8 text-accent" />
            <p className="text-sm font-bold">Release to add art files</p>
            <p className="text-xs text-muted">.wplace files</p>
          </div>
        </div>
      )}

      <MyArtsPanel
        open={isPanelOpen}
        arts={arts}
        selectedId={liveSelectedId}
        savedAt={saveState.savedAt}
        onClose={closePanel}
        onSelect={(id) => { setIsPanelOpen(false); pickFromList(id); }}
        onDelete={deleteArt}
        onDeleteAll={() => setIsClearing(true)}
        summaryForArt={summaryForArt}
        onAdd={() => { setIsPanelOpen(false); openUpload(); }}
      />

      {isUploadOpen && (
        <UploadModal
          arts={arts}
          home={home}
          homeRatio={homeRatio}
          imported={imported?.arts}
          initialFiles={droppedFiles}
          onClose={closeUpload}
          onSave={(entries) => {
            firstToolUse();
            const result = addArts(entries.map((e) => e.art), imported, entries.map((e) => e.snapSource ?? null));
            if (result?.arts?.length) {
              if (imported?.arts?.length) activity.recordImport(result.arts.length);
              else result.arts.forEach((a) => activity.recordAdded(a._id, a.name));
            }
            // Snap committed arts' templates in the background (sequential queue);
            // import success never waits on it.
            if (result?.arts?.length) {
              import("../services/captureSnap.js")
                .then((m) => {
                  result.arts.forEach((art, i) => {
                    if (!result.snapSources?.[i]) return;
                    // Compute chained after this art's snap lands, so the
                    // summary exists before the art is ever clicked.
                    void m.enqueueSnap(art, result.snapSources[i])
                      .then((record) => { if (record) statsSchedRef.current?.enqueueImportStats(art); })
                      .catch(() => {});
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
                    if (art) {
                  await store.putSnapped(art, snapped);
                  statsSchedRef.current?.enqueueImportStats(art);
                }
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

      {isDataOpen && (
        <DataModal onClose={() => setIsDataOpen(false)} onExport={exportBackup} onImport={handleImport} />
      )}

      <div className="sr-only" role="status">{announce}</div>
      <Toast toast={toast} onAction={runToastAction} onPause={pauseToast} onResume={resumeToast} />
    </>
  );
}
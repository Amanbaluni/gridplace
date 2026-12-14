import { sanitizeArt } from "../utils/artValidation.js";
import { MODE_IDS, SORT_KEYS } from "../utils/arrangements.js";

// Everything is kept in localStorage, so the board is still there when the browser is closed and
// opened again. It is kept for one week: every visit, and every hour while the page stays open,
// pushes that deadline a week further. If nobody comes back for a week, the next visit finds the
// deadline passed and wipes the saved data first, so an old board never reappears.
const PREFIX = "gridplace-";
const BOARD_KEY = `${PREFIX}board`;
const MODE_KEY = `${PREFIX}mode`;
const SORT_KEY = `${PREFIX}sort`;
const EXPIRES_KEY = `${PREFIX}expires`;

export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;   // one week
const KEEP_ALIVE_MS = 60 * 60 * 1000;            // while the page is open the deadline is renewed every hour

const store = () => window.localStorage;
const emptyBoard = () => ({ arts: [], layout: null, ratio: null });

function read(key) {
  try { return store().getItem(key); } catch { return null; }
}
// Returns false when the browser refused (storage full, or blocked in private browsing).
function write(key, value) {
  try {
    store().setItem(key, value);
    return true;
  } catch (error) {
    console.error("Could not save:", error);
    return false;
  }
}

// ---- the one-week deadline
function expiry() {
  const value = Number(read(EXPIRES_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export const isExpired = (now = Date.now()) => {
  const at = expiry();
  return at !== null && at <= now;
};

// Pushes the deadline a week from now. Called on every visit, every save and every hour.
export function renewExpiry(now = Date.now()) {
  write(EXPIRES_KEY, String(now + KEEP_MS));
}

// Deletes everything this app saved.
export function wipeSaved() {
  try {
    for (const key of Object.keys(store())) if (key.startsWith(PREFIX)) store().removeItem(key);
  } catch (error) {
    console.error("Could not clear the saved board:", error);
  }
}

// Boards saved by the older version lived in sessionStorage; adopt one once so nothing is lost.
// (Temporary migration: delete this function and its call in startSession() once no old tab can still
// be open, i.e. from January 2027.)
function adoptOldSession() {
  try {
    const old = window.sessionStorage.getItem("gridplace-board");
    if (old && read(BOARD_KEY) === null) write(BOARD_KEY, old);
    for (const [from, to] of [["gridplace-mode", MODE_KEY], ["gridplace-sort", SORT_KEY]]) {
      const value = window.sessionStorage.getItem(from);
      if (value && read(to) === null) write(to, value);
    }
    ["gridplace-board", "gridplace-mode", "gridplace-sort"].forEach((key) => window.sessionStorage.removeItem(key));
  } catch {
    // no sessionStorage: nothing to adopt
  }
}

// A notice about the one-week deadline, waiting to be shown by the page: { kind: "cleared" } when a
// saved board was wiped, or { kind: "expiring", hours } when it was nearly cleared. Keeping the
// policy is important, but the user should never lose a board without being told why.
let sessionNotice = null;
const CLEARED_NOTE_KEY = `${PREFIX}cleared`;   // survives the reload that keepAlive() starts
const WARN_BEFORE_MS = 24 * 60 * 60 * 1000;    // a visit this close to the deadline gets a warning

function readClearedNote() {
  try { return window.sessionStorage.getItem(CLEARED_NOTE_KEY) === "1"; } catch { return false; }
}
function clearClearedNote() {
  try { window.sessionStorage.removeItem(CLEARED_NOTE_KEY); } catch { /* no sessionStorage */ }
}
function noteCleared() {
  try { window.sessionStorage.setItem(CLEARED_NOTE_KEY, "1"); } catch { /* no sessionStorage */ }
}

// Called once when the page starts, before anything is read: wipes an expired board, then renews the
// deadline because someone is here again. Returns (and remembers) a notice for the page to show.
export function startSession() {
  const hadBoard = read(BOARD_KEY) !== null;
  const at = expiry();
  const expired = at !== null && at <= Date.now();
  const cleared = readClearedNote();

  if (expired) wipeSaved();
  adoptOldSession();
  clearClearedNote();
  renewExpiry();

  if (expired && hadBoard) sessionNotice = { kind: "cleared" };
  else if (cleared) sessionNotice = { kind: "cleared" };
  else if (at !== null && !expired && at - Date.now() <= WARN_BEFORE_MS) {
    sessionNotice = { kind: "expiring", hours: Math.max(1, Math.ceil((at - Date.now()) / 3_600_000)) };
  } else sessionNotice = null;
  return sessionNotice;
}

// Returns the notice once, so a re-render (or React's development double-mount) can't show it twice.
export function takeSessionNotice() {
  const notice = sessionNotice;
  sessionNotice = null;
  return notice;
}

// Keeps the deadline moving while the page is open or comes back to the front. If the device slept past
// the deadline in the meantime, the data is wiped and the page restarts empty instead of silently
// reviving an expired board; the note tells the reloaded page to explain what happened. Returns a
// function that stops it.
export function keepAlive() {
  const tick = () => {
    if (isExpired()) {
      wipeSaved();
      noteCleared();
      window.location.reload();
      return;
    }
    renewExpiry();
  };
  const onVisible = () => { if (!document.hidden) tick(); };
  const timer = setInterval(tick, KEEP_ALIVE_MS);
  document.addEventListener("visibilitychange", onVisible);
  return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
}

// ---- the board
// `ratio` is the board shape (width / height) the saved layout was made for, or null if unknown.
export function loadBoard() {
  try {
    const saved = JSON.parse(read(BOARD_KEY));
    if (!saved || typeof saved !== "object") return emptyBoard();
    // keep only usable arts, so one damaged entry can't break the whole board
    const ids = new Set();
    const arts = [];
    for (const raw of Array.isArray(saved.arts) ? saved.arts : []) {
      const art = sanitizeArt(raw);
      if (!art || ids.has(art._id)) continue;
      ids.add(art._id);
      arts.push(art);
    }
    return {
      arts,
      layout: saved.layout ?? null,
      ratio: Number.isFinite(saved.ratio) && saved.ratio > 0 ? saved.ratio : null,
    };
  } catch (error) {
    console.error("Could not read the saved board:", error);
    return emptyBoard();
  }
}

// Saves arts, layout and board shape together. The screen already shows the new state, so a failure
// doesn't undo anything; it returns false so the page can tell the user the board won't survive a reload.
export function saveBoard({ arts, layout, ratio }) {
  const saved = write(BOARD_KEY, JSON.stringify({ arts, layout, ratio }));
  renewExpiry();
  return saved;
}

// Another tab of this app saves to the same place, and each tab would overwrite what the other did.
// `onChange(board)` is called with the board the other tab saved (an empty one if it was cleared), so
// this tab can show it instead. Returns a function that stops listening.
export function watchBoard(onChange) {
  const onStorage = (event) => {
    if (event.storageArea !== store() || (event.key !== null && event.key !== BOARD_KEY)) return;   // key === null: storage was cleared
    onChange(loadBoard());
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

// ---- the chosen arrangement and sort order
export function loadMode() {
  const mode = read(MODE_KEY);
  return MODE_IDS.includes(mode) ? mode : "free";
}
export function saveMode(mode) {
  write(MODE_KEY, mode);
  renewExpiry();
}

export function loadSort() {
  const sort = read(SORT_KEY);
  return SORT_KEYS.includes(sort) ? sort : "name";
}
export function saveSort(sort) {
  write(SORT_KEY, sort);
  renewExpiry();
}

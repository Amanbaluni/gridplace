import { isValidArt } from "../utils/artValidation.js";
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
function write(key, value) {
  try { store().setItem(key, value); } catch (error) { console.error("Could not save:", error); }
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

// Called once when the page starts, before anything is read: wipes an expired board, then renews the
// deadline because someone is here again.
export function startSession() {
  if (isExpired()) wipeSaved();
  adoptOldSession();
  renewExpiry();
}

// Keeps the deadline moving while the page is open or comes back to the front. If the device slept past
// the deadline in the meantime, the data is wiped and the page restarts empty instead of silently
// reviving an expired board. Returns a function that stops it.
export function keepAlive() {
  const tick = () => {
    if (isExpired()) { wipeSaved(); window.location.reload(); return; }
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
    const arts = (Array.isArray(saved.arts) ? saved.arts : []).filter((art) => {
      if (!isValidArt(art) || ids.has(art._id)) return false;
      ids.add(art._id);
      return true;
    });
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

// Saves arts, layout and board shape together. Best effort: the screen already shows the new state.
export function saveBoard({ arts, layout, ratio }) {
  write(BOARD_KEY, JSON.stringify({ arts, layout, ratio }));
  renewExpiry();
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

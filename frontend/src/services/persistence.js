import { parseBoardDocument } from "../board/model/schema.js";
import { MODE_IDS, SORT_KEYS } from "../utils/arrangements.js";

// Everything is kept in localStorage, so the board is still there when the browser is closed and
// opened again. It is kept for 30 days: every visit, every save and every hour while the page stays
// open pushes that deadline 30 days further. A visit in the last five days gets a warning, and a
// visit after the deadline wipes the saved board first, so an old board never reappears.
//
// If the saved text can't be read, nothing is written over it. The raw text is copied to
// `gridplace-quarantine` and the page offers Export / Restore / Discard; the board key itself stays
// exactly as it was until the user chooses (see ADR-14).
const PREFIX = "gridplace-";
export const BOARD_KEY = `${PREFIX}board`;
const MODE_KEY = `${PREFIX}mode`;
const SORT_KEY = `${PREFIX}sort`;
const EXPIRES_KEY = `${PREFIX}expires`;
export const QUARANTINE_KEY = `${PREFIX}quarantine`;
const CLEARED_NOTE_KEY = `${PREFIX}cleared`;   // survives the reload that keepAlive() starts
const PROBE_KEY = `${PREFIX}probe`;            // written and removed again to test that storage works
const HINT_KEY = `${PREFIX}hint-seen`;         // the dock has been used once: stop teaching

const DAY_MS = 24 * 60 * 60 * 1000;
export const KEEP_MS = 30 * DAY_MS;            // a board this old is deleted on the next visit
export const WARN_BEFORE_MS = 5 * DAY_MS;      // a visit this close to the deadline warns (day 25)
const KEEP_ALIVE_MS = 60 * 60 * 1000;          // while the page is open the deadline is renewed every hour

const store = () => window.localStorage;
const emptyDocument = () => ({ arts: [], layout: null, ratio: null, rev: 0, writerId: null, updatedAt: null });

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
function remove(key) {
  try { store().removeItem(key); } catch { /* storage unavailable */ }
}
function allKeys() {
  try {
    const s = store();
    const keys = [];
    for (let i = 0; i < s.length; i++) keys.push(s.key(i));
    return keys;
  } catch { return []; }
}

// ---- per-tab write metadata (rev is what makes last-write-wins observable)
let writerId = null;
let lastRev = 0;

export function setWriterId(id) { writerId = typeof id === "string" ? id : null; }
export const getWriterId = () => writerId;
export const getRev = () => lastRev;
// A board adopted from another tab already has its revision; the next local write must be above it.
export function adoptRevision(rev) {
  if (Number.isInteger(rev) && rev > lastRev) lastRev = rev;
}

// ---- save state, so the page can keep a warning up instead of showing a toast once
let pending = null;   // the document whose write failed; retried on visibility, online, pagehide or the next command
let saveState = { ok: true, pending: false, blocked: false, rev: 0, reason: null };
const saveListeners = new Set();

function setSaveState(patch) {
  saveState = { ...saveState, ...patch };
  for (const listener of saveListeners) {
    try { listener(saveState); } catch (error) { console.error(error); }
  }
}

// The page shows a persistent "not saved" banner while `ok` is false; a listener is called at once
// with the current state so a component that mounts after the failure still sees it.
export function getSaveState() { return saveState; }
export function subscribeSaveState(listener) {
  saveListeners.add(listener);
  return () => saveListeners.delete(listener);
}

// Writing and removing a tiny key is the cheapest way to know early whether saving will work at all.
export function probeStorage() {
  try {
    store().setItem(PROBE_KEY, "1");
    store().removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

// ---- the 30-day deadline
function expiry() {
  const value = Number(read(EXPIRES_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export const isExpired = (now = Date.now()) => {
  const at = expiry();
  return at !== null && at <= now;
};

// Pushes the deadline 30 days from now. Called on every visit, every save and every hour.
export function renewExpiry(now = Date.now()) {
  write(EXPIRES_KEY, String(now + KEEP_MS));
}

// The first run teaches once: the dock stays out at rest and the empty board explains itself until
// the user actually does something. The flag is prefixed, so `wipeSaved()` clears it with everything
// else this app saved.
export const hasSeenHint = () => read(HINT_KEY) === "1";
export function markHintSeen() {
  write(HINT_KEY, "1");
}

// Deletes everything this app saved, including the quarantine copy and a pending write.
export function wipeSaved() {
  for (const key of allKeys()) if (key.startsWith(PREFIX)) remove(key);
  pending = null;
  lastRev = 0;
  quarantineActive = false;
  loadReport = { excluded: [], quarantine: null };
  setSaveState({ ok: true, pending: false, blocked: false, rev: 0, reason: null });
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

// ---- notices and the load report
// A notice about the deadline waiting to be shown by the page: { kind: "cleared" } or
// { kind: "expiring", days, hours }. The user should never lose a board without being told why.
let sessionNotice = null;
let loadReport = { excluded: [], quarantine: null };   // excluded arts and a corrupt board's raw text
let quarantineActive = false;

function readClearedNote() {
  try { return window.sessionStorage.getItem(CLEARED_NOTE_KEY) === "1"; } catch { return false; }
}
function clearClearedNote() {
  try { window.sessionStorage.removeItem(CLEARED_NOTE_KEY); } catch { /* no sessionStorage */ }
}
function noteCleared() {
  try { window.sessionStorage.setItem(CLEARED_NOTE_KEY, "1"); } catch { /* no sessionStorage */ }
}

// Reads the saved board without ever writing over it. A parse failure copies the raw text to the
// quarantine key and leaves `gridplace-board` untouched.
function readStoredBoard() {
  const raw = read(BOARD_KEY);
  if (raw === null) {
    quarantineActive = false;
    lastRev = 0;
    loadReport = { excluded: [], quarantine: null };
    return { document: emptyDocument(), raw: null };
  }

  const result = parseBoardDocument(raw, { mode: "stored" });
  if (!result.document) {
    write(QUARANTINE_KEY, raw);   // a copy, not a move: the board key must stay as it was
    quarantineActive = true;
    lastRev = 0;
    loadReport = { excluded: [], quarantine: { raw, errors: result.errors, at: Date.now() } };
    return { document: emptyDocument(), raw };
  }

  quarantineActive = false;
  lastRev = result.document.rev;
  loadReport = { excluded: result.excluded, quarantine: null };
  return { document: result.document, raw };
}

// Called once when the page starts, before anything is read: wipes an expired board, then renews the
// deadline because someone is here again. Returns (and remembers) a notice for the page to show.
export function startSession(now = Date.now()) {
  installFlushHooks();
  const hadBoard = read(BOARD_KEY) !== null;
  const at = expiry();
  const expired = at !== null && at <= now;
  const cleared = readClearedNote();
  const remaining = at !== null ? at - now : null;

  if (expired) wipeSaved();
  adoptOldSession();
  clearClearedNote();
  renewExpiry(now);
  if (!expired) readStoredBoard();
  if (!probeStorage()) setSaveState({ ok: false, pending: false, blocked: true, rev: lastRev, reason: "unavailable" });

  if (expired && hadBoard) sessionNotice = { kind: "cleared" };
  else if (cleared) sessionNotice = { kind: "cleared" };
  else if (!expired && remaining !== null && remaining <= WARN_BEFORE_MS) {
    const days = Math.max(1, Math.ceil(remaining / DAY_MS));
    sessionNotice = { kind: "expiring", days, hours: Math.max(1, Math.ceil(remaining / 3_600_000)) };
  } else sessionNotice = null;
  return sessionNotice;
}

// Returns the notice once, so a re-render (or React's development double-mount) can't show it twice.
export function takeSessionNotice() {
  const notice = sessionNotice;
  sessionNotice = null;
  return notice;
}

// What the load found besides the board: arts that were dropped, and a corrupt board's raw text.
// The report is kept (not cleared) so a development double-mount can read it again; the page
// dismisses the dialogs by its own state.
export function takeLoadReport() {
  return { excluded: loadReport.excluded, quarantine: loadReport.quarantine };
}
export const getQuarantine = () => loadReport.quarantine;

// Keeps the deadline moving while the page is open or comes back to the front. If the device slept past
// the deadline in the meantime, the data is wiped and the page restarts empty instead of silently
// reviving an expired board; the note tells the reloaded page to explain what happened. Returns a
// function that stops it.
export function keepAlive() {
  installFlushHooks();
  const tick = () => {
    if (isExpired()) {
      wipeSaved();
      noteCleared();
      window.location.reload();
      return;
    }
    if (pending) retrySave();
    renewExpiry();
  };
  const onVisible = () => { if (!document.hidden) tick(); };
  const timer = setInterval(tick, KEEP_ALIVE_MS);
  document.addEventListener("visibilitychange", onVisible);
  return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
}

// ---- the board
// Loads the saved document. A corrupt board yields an empty one (and a quarantine notice) but is
// never overwritten; callers can check `isQuarantined()` before saving.
export function loadBoard() {
  return readStoredBoard().document;
}

// Reads the board without recording a quarantine report or changing module state. Used by the sync
// channel, which must not treat a remote tab's half-written key as this tab's problem.
export function peekBoard() {
  const raw = read(BOARD_KEY);
  if (raw === null) return { exists: false, document: emptyDocument() };
  const result = parseBoardDocument(raw, { mode: "stored" });
  return { exists: true, document: result.document };
}

export const isQuarantined = () => quarantineActive;

// The revision currently in storage, even if this tab has not processed the message about it yet.
// Without it a busy tab could write revision 6 over another tab's 6, which the other tab (having
// already seen 6) would ignore, leaving the two screens disagreeing until the next change.
function storedRev() {
  const raw = read(BOARD_KEY);
  if (raw === null) return 0;
  try {
    const rev = JSON.parse(raw)?.rev;
    return Number.isInteger(rev) && rev > 0 ? rev : 0;
  } catch {
    return 0;
  }
}

// Saves arts, layout and board shape together, with a fresh revision and this tab's id. The screen
// already shows the new state, so a failure doesn't undo anything; it returns false and keeps the
// document pending so the page can show a persistent warning and retry.
export function saveBoard({ arts, layout, ratio }) {
  if (quarantineActive) {
    setSaveState({ ok: false, pending: false, blocked: true, rev: lastRev, reason: "quarantine" });
    return false;
  }
  const rev = Math.max(lastRev, storedRev()) + 1;
  const document = { arts, layout, ratio, rev, writerId, updatedAt: Date.now() };
  const saved = write(BOARD_KEY, JSON.stringify(document));
  if (saved) {
    lastRev = document.rev;
    pending = null;
    renewExpiry();
    setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null });
  } else {
    pending = document;
    setSaveState({ ok: false, pending: true, blocked: false, rev: lastRev, reason: "quota" });
  }
  return saved;
}

// Tries the pending write again. A revision above any adopted remote board is used, so a retry after
// another tab's write still wins the last-write-wins order.
export function retrySave() {
  if (!pending) return saveState.ok;
  const document = { ...pending, rev: Math.max(lastRev, storedRev()) + 1, writerId, updatedAt: Date.now() };
  const saved = write(BOARD_KEY, JSON.stringify(document));
  if (saved) {
    lastRev = document.rev;
    pending = null;
    renewExpiry();
    setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null });
  } else {
    pending = document;
    setSaveState({ ok: false, pending: true, blocked: false, rev: lastRev, reason: "quota" });
  }
  return saved;
}

// Drops a failed local write that another tab's newer board has replaced; retrying it would overwrite
// that board for no reason.
export function cancelPending() {
  pending = null;
  setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null });
}

let flushInstalled = false;
function installFlushHooks() {
  if (flushInstalled) return;
  flushInstalled = true;
  const flush = () => { if (pending) retrySave(); };
  window.addEventListener("pagehide", flush);
  window.addEventListener("online", flush);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) flush(); });
}

// Discards the quarantined copy *and* the unreadable board. This is the only path that deletes them.
export function discardQuarantine() {
  remove(QUARANTINE_KEY);
  remove(BOARD_KEY);
  quarantineActive = false;
  lastRev = 0;
  pending = null;
  loadReport = { excluded: [], quarantine: null };
  setSaveState({ ok: true, pending: false, blocked: false, rev: 0, reason: null });
}

// Restores the quarantined text after it has been fixed. Validating happens first, so a still-broken
// board is left in quarantine instead of being written as an empty board.
export function restoreSavedBoard() {
  const raw = read(QUARANTINE_KEY);
  if (raw === null) return { ok: false, message: "There is no quarantined board to restore." };
  const result = parseBoardDocument(raw, { mode: "stored" });
  if (!result.document) {
    return { ok: false, message: result.errors[0]?.message ?? "The saved board still has a problem." };
  }
  const document = {
    ...result.document,
    rev: Math.max(lastRev, result.document.rev) + 1,
    writerId,
    updatedAt: Date.now(),
  };
  if (!write(BOARD_KEY, JSON.stringify(document))) {
    return { ok: false, message: "This browser can't save the board right now." };
  }
  remove(QUARANTINE_KEY);
  quarantineActive = false;
  lastRev = document.rev;
  loadReport = { excluded: result.excluded, quarantine: null };
  setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null });
  return { ok: true };
}

// Another tab of this app saves to the same place. Kept for callers that only need the storage event;
// the running app uses syncChannel, which also names the tab that wrote.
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

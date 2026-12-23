import { DROP_DETAIL, DROP_REASONS, parseBoardDocument } from "../board/model/schema.js";
import { MAX_NAME_LENGTH } from "../board/model/limits.js";
import { MODE_IDS, SORT_KEYS } from "../board/model/layout/arrangements.js";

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
const QUARANTINE_KEY = `${PREFIX}quarantine`;
const EXCLUDED_KEY = `${PREFIX}excluded`;      // the raw entries of arts this version could not load
const CLEARED_NOTE_KEY = `${PREFIX}cleared`;   // survives the reload that keepAlive() starts
const PROBE_KEY = `${PREFIX}probe`;            // written and removed again to test that storage works
const HINT_KEY = `${PREFIX}hint-seen`;         // the tray has been used once: stop teaching
const GRIP_HINT_KEY = `${PREFIX}grip-hint-seen`;   // the touch long-press grips have been shown once

const DAY_MS = 24 * 60 * 60 * 1000;
export const KEEP_MS = 30 * DAY_MS;            // a board this old is deleted on the next visit
const WARN_BEFORE_MS = 5 * DAY_MS;             // a visit this close to the deadline warns (day 25)
const KEEP_ALIVE_MS = 60 * 60 * 1000;          // while the page is open the deadline is renewed every hour

const store = () => window.localStorage;
const emptyDocument = () => ({ arts: [], layout: null, ratio: null, rev: 0, writerId: null, updatedAt: null });

function read(key) {
  try { return store().getItem(key); } catch { return null; }
}
// The error behind the last refused write. A full disk and a blocked storage are both failures, but
// only the first is a quota problem, so the message the page shows has to know which one it was.
let lastWriteError = null;
// Returns false when the browser refused (storage full, or blocked in private browsing).
function write(key, value) {
  try {
    store().setItem(key, value);
    lastWriteError = null;
    return true;
  } catch (error) {
    lastWriteError = error;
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
// Its save time is adopted too (null for a board that was wiped), so "last saved" names the newest
// write in this browser, not just this tab's.
export function adoptRevision(rev, updatedAt = undefined) {
  if (Number.isInteger(rev) && rev > lastRev) lastRev = rev;
  if (updatedAt !== undefined) setSaveState({ savedAt: Number.isFinite(updatedAt) ? updatedAt : null });
}

// ---- save state, so the page can keep a warning up instead of showing a toast once
let pending = null;   // the document whose write failed; retried on visibility, online, pagehide or the next command
let saveState = { ok: true, pending: false, blocked: false, rev: 0, reason: null, savedAt: null };
const saveListeners = new Set();

function setSaveState(patch) {
  saveState = { ...saveState, ...patch };
  for (const listener of saveListeners) {
    try { listener(saveState); } catch (error) { console.error(error); }
  }
}

// The state after a refused write. `blocked` is kept: a browser that refused the probe still can't
// save, whatever the error object of the moment is called.
function saveFailure(pendingWrite) {
  // Engine error names vary (QuotaExceededError, NS_ERROR_DOM_QUOTA_REACHED, message-only):
  // match the word quota anywhere in name or message rather than one engine's exact name.
  const quota = /quota/i.test(`${lastWriteError?.name ?? ""} ${lastWriteError?.message ?? ""}`);
  return {
    ok: false,
    pending: pendingWrite,
    blocked: saveState.blocked,
    rev: lastRev,
    reason: quota && !saveState.blocked ? "quota" : "unavailable",
  };
}

// The page shows a persistent "not saved" banner while `ok` is false; a listener is called at once
// with the current state so a component that mounts after the failure still sees it.
export function getSaveState() { return saveState; }
// The document whose write failed and is waiting to retry, or null. The crash screen's backup
// prefers this over storage so it never silently downloads an older board than the screen showed.
export const getPendingDocument = () => pending;
export function subscribeSaveState(listener) {
  saveListeners.add(listener);
  return () => saveListeners.delete(listener);
}

// Writing and removing a tiny key is the cheapest way to know early whether saving will work at all.
function probeStorage() {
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

// What the stored deadline means right now. A deadline further away than the whole window can only
// come from the clock moving, so the time left is clamped instead of being trusted: an inflated
// value must not hide a warning, and a negative one must not read as a normal visit.
function deadline(now) {
  const at = expiry();
  if (at === null) return { remaining: null, expired: false };
  const left = at - now;
  return {
    remaining: Math.max(0, Math.min(left, KEEP_MS)),
    expired: left <= 0,
  };
}

export const isExpired = (now = Date.now()) => deadline(now).expired;

// Pushes the deadline 30 days from now. Called on every visit, every save and every hour.
function renewExpiry(now = Date.now()) {
  write(EXPIRES_KEY, String(now + KEEP_MS));
}

// The first run teaches once: the tray stays out at rest and the empty board explains itself until
// the user actually does something. The flag is prefixed, so `wipeSaved()` clears it with everything
// else this app saved.
export const hasSeenHint = () => read(HINT_KEY) === "1";
export function markHintSeen() {
  write(HINT_KEY, "1");
}
export const hasSeenGripHint = () => read(GRIP_HINT_KEY) === "1";
export function markGripHintSeen() {
  write(GRIP_HINT_KEY, "1");
}

// Deletes everything this app saved, including the quarantine copy and a pending write. A board that
// reached its deadline does not take the quarantine of a *different*, damaged board with it.
export function wipeSaved({ keepQuarantine = false } = {}) {
  for (const key of allKeys()) {
    if (!key.startsWith(PREFIX)) continue;
    if (keepQuarantine && key === QUARANTINE_KEY) continue;
    remove(key);
  }
  pending = null;
  lastRev = 0;
  quarantineActive = false;
  loadReport = { excluded: [], quarantine: null };
  armExcludedHold(loadReport.excluded);
  setSaveState({ ok: true, pending: false, blocked: false, rev: 0, reason: null, savedAt: null });
  notifyWiped();
}

// A tab that removes the board says so, so the other tabs drop it without waiting for their own
// throttled storage event.
const wipeListeners = new Set();
export function subscribeWipe(listener) {
  wipeListeners.add(listener);
  return () => wipeListeners.delete(listener);
}
function notifyWiped() {
  for (const listener of wipeListeners) {
    try { listener(); } catch (error) { console.error(error); }
  }
}

// Boards saved by the older version lived in sessionStorage; adopt one once so nothing is lost.
// An old key is only removed after its value is safely in localStorage, so a refused write leaves it
// where a later visit can still find it.
// (Temporary migration: delete this function and its call in startSession() once no old tab can still
// be open, i.e. from January 2027.)
function adoptOldSession() {
  try {
    for (const [from, to] of [["gridplace-board", BOARD_KEY], ["gridplace-mode", MODE_KEY], ["gridplace-sort", SORT_KEY]]) {
      const value = window.sessionStorage.getItem(from);
      if (value === null) continue;
      if (read(to) === null && !write(to, value)) continue;
      window.sessionStorage.removeItem(from);
    }
  } catch {
    // no sessionStorage: nothing to adopt
  }
}

// ---- notices and the load report
// A notice about the deadline waiting to be shown by the page: { kind: "cleared" } or
// { kind: "expiring", days, hours }. The user should never lose a board without being told why.
let sessionNotice = null;
let startWiped = false; // the startup expiry wipe fired (for late wipe-hook registrants)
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

// ---- arts that could not be loaded
// A saved board can contain entries this version can't show (too large, over a cap, a duplicate).
// The board that loads leaves them out, and the next save would drop them from storage too, so their
// raw entries are copied to a key of their own first and the mount save is held until the user has
// seen the list. A reload without dismissing re-reads that copy.
let excludedHold = false;

function rememberExcluded(excluded) {
  if (!excluded.length) return;
  // Whole entries (name, reason, detail, art), not just the arts: several reasons are relative
  // to the board they were excluded from (board-full, pixel-budget, duplicates), so re-deriving
  // them later from the copy alone would call those arts valid and quietly lose them.
  const raw = JSON.stringify(excluded);
  if (read(EXCLUDED_KEY) === raw) return;   // already kept: a second read must not write again
  write(EXCLUDED_KEY, raw);
}

// The one place the hold is armed or cleared. Invariant: after every load path (stored board,
// missing board, quarantine, restore) `excludedHold` matches whether the current load report
// lists excluded arts — a stale hold blocks all saving with no dialog to dismiss it, and a
// missing hold lets the next save drop the kept arts for good.
function armExcludedHold(excluded) {
  if (excluded.length) rememberExcluded(excluded);
  excludedHold = excluded.length > 0;
}

// The kept copy, described the same way the first load described it. Copies written by this
// version carry their reason and detail, which are trusted after basic shape checks (the key is
// this app's own storage; a tampered copy degrades to sane fallbacks, never to a crash). Copies
// written by older versions hold raw arts only: those are run through the schema again, so
// intrinsic exclusions are re-derived exactly as before (board-relative ones may lapse — that is
// the documented legacy fallback, and such copies are rewritten in the new format on next load).
function readExcludedCopy() {
  const raw = read(EXCLUDED_KEY);
  if (raw === null) return [];
  try {
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) return [];
    if (entries.some((entry) => entry && typeof entry === "object" && "art" in entry)) {
      const known = new Set(DROP_REASONS);
      return entries
        .filter((entry) => entry && typeof entry === "object" && entry.art && typeof entry.art === "object")
        .map((entry) => {
          const reason = known.has(entry.reason) ? entry.reason : "invalid";
          return {
            name: (typeof entry.name === "string" ? entry.name : typeof entry.art.name === "string" ? entry.art.name : "Untitled art").slice(0, MAX_NAME_LENGTH),
            reason,
            detail: typeof entry.detail === "string" && entry.detail ? entry.detail : DROP_DETAIL[reason],
            art: entry.art,
          };
        });
    }
    return parseBoardDocument({ arts: entries }, { mode: "stored" }).excluded;
  } catch {
    return [];
  }
}

export const isHoldingExcluded = () => excludedHold;

// Called once the user has seen (and had the chance to download) the list: the board may now be
// saved without those arts, so the copy is dropped.
export function releaseExcluded() {
  excludedHold = false;
  remove(EXCLUDED_KEY);
}

// Reads the saved board without ever writing over it. A parse failure copies the raw text to the
// quarantine key and leaves `gridplace-board` untouched.
function readStoredBoard() {
  const raw = read(BOARD_KEY);
  if (raw === null) {
    quarantineActive = false;
    lastRev = 0;
    setSaveState({ savedAt: null });
    loadReport = { excluded: [], quarantine: null };
    armExcludedHold(loadReport.excluded);
    return { document: emptyDocument(), raw: null };
  }

  const result = parseBoardDocument(raw, { mode: "stored" });
  if (!result.document) {
    // Only the first unreadable board is kept: a later one must not overwrite the copy the user has
    // not decided about yet.
    if (read(QUARANTINE_KEY) === null) write(QUARANTINE_KEY, raw);
    quarantineActive = true;
    lastRev = 0;
    setSaveState({ savedAt: null });
    loadReport = { excluded: [], quarantine: { raw, errors: result.errors, at: Date.now() } };
    armExcludedHold(loadReport.excluded);
    return { document: emptyDocument(), raw };
  }

  quarantineActive = false;
  lastRev = result.document.rev;
  setSaveState({ savedAt: Number.isFinite(result.document.updatedAt) ? result.document.updatedAt : null });
  loadReport = { excluded: result.excluded, quarantine: null };
  if (!result.excluded.length) {
    const kept = readExcludedCopy();
    if (kept.length) loadReport.excluded = kept;   // not dismissed yet: show them again
  }
  armExcludedHold(loadReport.excluded);
  return { document: result.document, raw };
}

// Called once when the page starts, before anything is read: adopts an older version's board, wipes
// an expired one, then renews the deadline because someone is here again. The expiry test runs on
// what was adopted, so a board that arrives from the old sessionStorage store is subject to it too.
// Returns (and remembers) a notice for the page to show.
export function startSession(now = Date.now()) {
  installFlushHooks();
  adoptOldSession();
  const hadBoard = read(BOARD_KEY) !== null;
  const { remaining, expired } = deadline(now);
  const cleared = readClearedNote();

  if (expired) wipeSaved({ keepQuarantine: true }); else readStoredBoard();
  clearClearedNote();
  renewExpiry(now);
  if (!probeStorage()) setSaveState({ ok: false, pending: false, blocked: true, rev: lastRev, reason: "unavailable" });

  if (expired && hadBoard) sessionNotice = { kind: "cleared" };
  else if (cleared) sessionNotice = { kind: "cleared" };
  else if (!expired && remaining === null && hadBoard) {
    // A board whose expiry key is missing/corrupt: renewing below rewrites a valid deadline, so
    // the board is neither expired on a bookkeeping accident nor immortal — but say so once.
    sessionNotice = { kind: "renewed" };
  }
  else if (!expired && remaining !== null && remaining <= WARN_BEFORE_MS) {
    const days = Math.max(1, Math.ceil(remaining / DAY_MS));
    sessionNotice = { kind: "expiring", days, hours: Math.max(1, Math.ceil(remaining / 3_600_000)) };
  } else sessionNotice = null;
  // Recorded separately from the (consumable) notice: late registrants (the snapped-store
  // wipe hook, imported lazily after mount) still need to know the startup wipe happened,
  // because subscribeWipe listeners only hear about wipes from now on.
  startWiped = sessionNotice?.kind === "cleared";
  return sessionNotice;
}

// Whether startSession wiped an expired board. The notice below is consumed once by the page,
// but lazy registrants (snapped-store wipe hook) can only check this afterwards.
export function wasBoardWipedAtStart() {
  return startWiped;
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

// Keeps the deadline moving while the page is open or comes back to the front. If the device slept past
// the deadline in the meantime, the data is wiped and the page restarts empty instead of silently
// reviving an expired board; the note tells the reloaded page to explain what happened. Returns a
// function that stops it.
export function keepAlive() {
  installFlushHooks();
  const tick = () => {
    if (isExpired()) {
      wipeSaved({ keepQuarantine: true });
      noteCleared();
      window.location.reload();
      return;
    }
    if (pending) retrySave();
    renewExpiry();
  };
  const onVisible = () => { if (!document.hidden) tick(); };
  const timer = setInterval(tick, KEEP_ALIVE_MS);
  // The page being shown again is the only place that retries and renews on wake-up, so it owns the
  // `visibilitychange` listener; `installFlushHooks` must not add a second one (2.14).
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

// The revision in a stored document, without caring whether the rest of it is readable.
function revIn(raw) {
  if (raw === null) return 0;
  try {
    const rev = JSON.parse(raw)?.rev;
    return Number.isInteger(rev) && rev > 0 ? rev : 0;
  } catch {
    return 0;
  }
}

// The revision currently in storage, even if this tab has not processed the message about it yet.
// Read on every save, like the retry path below: trusting the cached revision alone meant a save
// landing inside the storage-event delivery window wrote a *lower* revision over a newer board
// from another tab, and that tab then ignored the regressed write — silent divergence. The read
// costs one parse of the stored document per save, which are user-paced, never per-frame.
function storedRev() {
  const rev = revIn(read(BOARD_KEY));
  if (rev > lastRev) lastRev = rev;
  return lastRev;
}

// Writes the document and proves it landed. localStorage can refuse a write, and another tab can
// write between the read and the write; either way the screen would show a board that storage does
// not have. The text is read back; if it differs, the revision actually stored is used for one more
// attempt. One retry, never a loop.
function writeDocument(document) {
  const text = JSON.stringify(document);
  if (!write(BOARD_KEY, text)) return null;
  if (read(BOARD_KEY) === text) return document;

  const rev = Math.max(lastRev, revIn(read(BOARD_KEY))) + 1;
  const retried = { ...document, rev, writerId, updatedAt: Date.now() };
  const retriedText = JSON.stringify(retried);
  if (!write(BOARD_KEY, retriedText)) return null;
  return read(BOARD_KEY) === retriedText ? retried : null;
}

// Saves arts, layout and board shape together, with a fresh revision and this tab's id. The screen
// already shows the new state, so a failure doesn't undo anything; it returns false and keeps the
// document pending so the page can show a persistent warning and retry.
export function saveBoard({ arts, layout, ratio }) {
  if (quarantineActive) {
    setSaveState({ ok: false, pending: false, blocked: true, rev: lastRev, reason: "quarantine" });
    return false;
  }
  const document = { arts, layout, ratio, rev: Math.max(lastRev, storedRev()) + 1, writerId, updatedAt: Date.now() };
  const written = writeDocument(document);
  if (!written) {
    pending = document;
    setSaveState(saveFailure(true));
    return false;
  }
  lastRev = written.rev;
  pending = null;
  renewExpiry();
  setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null, savedAt: written.updatedAt });
  return true;
}

// Tries the pending write again. A retry is the one save that can come long after this tab last
// looked at storage, so the revision there is read rather than assumed: it must not go backwards over
// a board another tab wrote while this one was failing.
export function retrySave() {
  if (!pending) return saveState.ok;
  const document = { ...pending, rev: Math.max(lastRev, revIn(read(BOARD_KEY))) + 1, writerId, updatedAt: Date.now() };
  const written = writeDocument(document);
  if (!written) {
    pending = document;
    setSaveState(saveFailure(true));
    return false;
  }
  lastRev = written.rev;
  pending = null;
  renewExpiry();
  setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null, savedAt: written.updatedAt });
  return true;
}

// Drops a failed local write that another tab's newer board has replaced; retrying it would overwrite
// that board for no reason. The reason storage gave is kept: a blocked browser is still blocked, and
// the rail should keep saying so.
export function cancelPending() {
  pending = null;
  setSaveState({ ok: true, pending: false, rev: lastRev });
}

let flushInstalled = false;
function installFlushHooks() {
  if (flushInstalled) return;
  flushInstalled = true;
  const flush = () => { if (pending) retrySave(); };
  window.addEventListener("pagehide", flush);
  window.addEventListener("online", flush);
}

// Discards the quarantined copy *and* the unreadable board. This is the only path that deletes them.
// Guard: another tab may already have discarded this quarantine and written a newer board — a stale
// dialog here must not delete that board (or broadcast a wipe that drops it in the other tab).
export function discardQuarantine() {
  const quarantined = read(QUARANTINE_KEY);
  const stored = read(BOARD_KEY);
  // "Replaced" = storage now holds a valid board that isn't the quarantined text. The corrupt
  // original itself (unparseable, or byte-identical) is still this tab's to discard.
  const replaced = stored !== null && stored !== quarantined
    && parseBoardDocument(stored, { mode: "stored" }).document !== null;
  const isQuarantinedBoard = !replaced;
  remove(QUARANTINE_KEY);
  if (isQuarantinedBoard) remove(BOARD_KEY);
  quarantineActive = false;
  lastRev = 0;
  pending = null;
  loadReport = { excluded: [], quarantine: null };
  armExcludedHold(loadReport.excluded);
  setSaveState({ ok: true, pending: false, blocked: false, rev: 0, reason: null, savedAt: null });
  if (isQuarantinedBoard) notifyWiped();
}

// Restores the quarantined text after it has been fixed. Validating happens first, so a still-broken
// board is left in quarantine instead of being written as an empty board.
export function restoreSavedBoard() {
  const raw = read(QUARANTINE_KEY);
  if (raw === null) return { ok: false, message: "There is no quarantined board to restore." };
  // Another tab already replaced the unreadable board with a valid one: restoring over it from
  // a stale dialog would lose their newer board. (The stored text merely differing from the
  // quarantine copy is normal when the copy was edited to fix it — the stored original is
  // still unparseable then, so only a *valid* different board counts as a replacement.)
  const stored = read(BOARD_KEY);
  if (stored !== null && stored !== raw
    && parseBoardDocument(stored, { mode: "stored" }).document !== null) {
    return { ok: false, message: "Another tab has already replaced this board." };
  }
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
  armExcludedHold(loadReport.excluded);
  setSaveState({ ok: true, pending: false, blocked: false, rev: lastRev, reason: null, savedAt: document.updatedAt });
  return { ok: true };
}

// ---- the chosen arrangement and sort order
export function loadMode() {
  const mode = read(MODE_KEY);
  if (mode === "sorted") return "grid";   // Sorted merged into Grid (prototype parity)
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

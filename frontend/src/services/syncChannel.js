import { BOARD_KEY, adoptRevision, getRev, getWriterId, peekBoard, setWriterId } from "./persistence.js";

// Two tabs of the app share one saved board. Last write wins, but the tab that loses its version is
// told which tab replaced it and can Undo (memory only). BroadcastChannel names the writer; the
// `storage` event is the fallback. There is deliberately no merge and no lock (ADR-07).

const CHANNEL_NAME = "gridplace-board";
const LABELS_KEY = "gridplace-tab-labels";   // which tab is "Tab 1" in this browser; prefixed so wipeSaved clears it
const PRESENCE_MS = 2 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;

function createId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

// Labels are cosmetic ("Board replaced by Tab 2"), so a lost race just means two tabs share a name.
function readLabels() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LABELS_KEY));
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((entry) => entry && typeof entry.id === "string"
      && Number.isInteger(entry.n) && Number.isFinite(entry.at) && now - entry.at < PRESENCE_MS);
  } catch {
    return [];
  }
}

function writeLabels(list) {
  try { window.localStorage.setItem(LABELS_KEY, JSON.stringify(list)); } catch { /* names are optional */ }
}

function allocateLabel(id) {
  const list = readLabels().filter((entry) => entry.id !== id);
  const used = new Set(list.map((entry) => entry.n));
  let n = 1;
  while (used.has(n)) n++;
  list.push({ id, n, at: Date.now() });
  writeLabels(list);
  return n;
}

function touchLabel(id, n) {
  const list = readLabels().filter((entry) => entry.id !== id);
  list.push({ id, n, at: Date.now() });
  writeLabels(list);
}

function releaseLabel(id) {
  writeLabels(readLabels().filter((entry) => entry.id !== id));
}

// Starts this tab's identity and listeners. `onRemote({ board, rev, label })` runs when another tab
// has written a newer revision; the caller adopts it and decides whether to show a notice.
// Returns { writerId, label, publish(rev), stop() }.
export function startSync({ onRemote }) {
  const writerId = createId();
  let labelNumber = allocateLabel(writerId);
  let label = `Tab ${labelNumber}`;
  setWriterId(writerId);

  let seenRev = getRev();          // the highest revision this tab has seen (its own or adopted)
  let stopped = false;
  let channel = null;

  const handle = (document, rev, from) => {
    if (stopped || !document) return;
    if (!Number.isInteger(rev) || rev < seenRev) return;
    // A revision equal to the one already seen used to be thrown away as a duplicate. Two tabs can
    // derive the same number (one writes while the other is mid-save), and then the screens would
    // disagree until the next change; only this tab's own echo is skipped, and anything else is
    // adopted — the caller compares the boards and keeps the current one when they match.
    if (rev === seenRev && document.writerId === getWriterId()) return;
    // Equal revisions from two different writers: adopt only from the greater writer id.
    // Both tabs then converge on the same winner (the greater id keeps its own board, the
    // lesser adopts it) instead of silently swapping boards.
    if (rev === seenRev && document.writerId < writerId) return;
    seenRev = Math.max(seenRev, rev);
    adoptRevision(rev, document.updatedAt);
    onRemote({ board: document, rev, label: from });
  };

  // A store with no board in it. Every tab that had one drops it, so a deleted board is not shown
  // (or saved back) in a tab that was in the background.
  const adoptEmpty = (from) => {
    if (seenRev === 0) return;
    seenRev = 0;
    adoptRevision(0, null);
    onRemote({ board: null, rev: 0, label: from });
  };

  // The tab that wrote the board is named from the label registry, so the storage-event path (which
  // carries no label) can still say "Tab 2" rather than "another tab".
  const labelOf = (id) => {
    const entry = readLabels().find((item) => item.id === id);
    return entry ? `Tab ${entry.n}` : null;
  };

  const readRemote = (from = null) => {
    const { document } = peekBoard();
    if (document) handle(document, document.rev, from || labelOf(document.writerId) || "another tab");
  };

  try {
    if (typeof BroadcastChannel === "function") {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event) => {
        const message = event.data;
        if (!message || message.writerId === writerId) return;
        if (message.wipe) { adoptEmpty(`${message.label ?? "another tab"}`); return; }
        if (!Number.isInteger(message.rev)) return;
        // No rev pre-filter here: `handle` is the single adoption gate for both transports. The
        // old `rev <= seenRev` drop discarded equal-rev writes from other writers that the storage
        // path adopts — visible only when a throttled background tab missed the storage event.
        readRemote(message.label);
      };
    }
  } catch {
    channel = null;   // the storage event still works
  }

  const onStorage = (event) => {
    if (event.storageArea && event.storageArea !== window.localStorage) return;
    if (event.key !== null && event.key !== BOARD_KEY) return;   // key === null: storage was cleared
    // `key === null` is the whole store being cleared; `newValue === null` is this app's board key
    // being removed. Neither leaves a board behind, so both take the empty path. A tab that ignored
    // the second one would keep showing — and later re-saving — a board the user just deleted.
    if (event.key === null || event.newValue === null) {
      adoptEmpty("another tab");
      return;
    }
    readRemote();
  };
  window.addEventListener("storage", onStorage);

  const heartbeat = setInterval(() => touchLabel(writerId, labelNumber), HEARTBEAT_MS);
  const onHide = () => releaseLabel(writerId);
  window.addEventListener("pagehide", onHide);
  // A page restored from the back/forward cache comes back with no label (pagehide released it) and
  // no fresh startSync: take a number again, so this tab is not nameless in the other tabs' notices.
  const onShow = (event) => {
    if (!event.persisted) return;
    labelNumber = allocateLabel(writerId);
    label = `Tab ${labelNumber}`;
  };
  window.addEventListener("pageshow", onShow);

  return {
    writerId,
    get label() { return label; },
    // Called after a successful save. The storage event already fires in other tabs; the channel
    // adds the tab's name and lets them react without waiting for the event.
    publish(rev) {
      if (Number.isInteger(rev) && rev > seenRev) seenRev = rev;
      try { channel?.postMessage({ writerId, label, rev }); } catch { /* channel closed */ }
    },
    // Tells the other tabs that there is no board any more, without waiting for their own storage
    // event (a background tab may be throttled).
    publishWipe() {
      seenRev = 0;
      try { channel?.postMessage({ writerId, label, wipe: true }); } catch { /* channel closed */ }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(heartbeat);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      releaseLabel(writerId);
      try { channel?.close(); } catch { /* already closed */ }
    },
  };
}

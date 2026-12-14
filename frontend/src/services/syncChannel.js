import { BOARD_KEY, adoptRevision, getRev, peekBoard, setWriterId } from "./persistence.js";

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
  const labelNumber = allocateLabel(writerId);
  const label = `Tab ${labelNumber}`;
  setWriterId(writerId);

  let seenRev = getRev();          // the highest revision this tab has seen (its own or adopted)
  let stopped = false;
  let channel = null;

  const handle = (document, rev, from) => {
    if (stopped || !document) return;
    if (!Number.isInteger(rev) || rev <= seenRev) return;   // older or duplicate: nothing to do
    seenRev = rev;
    adoptRevision(rev);
    onRemote({ board: document, rev, label: from });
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
        if (!Number.isInteger(message.rev) || message.rev <= seenRev) return;
        readRemote(message.label);
      };
    }
  } catch {
    channel = null;   // the storage event still works
  }

  const onStorage = (event) => {
    if (event.storageArea && event.storageArea !== window.localStorage) return;
    if (event.key !== null && event.key !== BOARD_KEY) return;   // key === null: storage was cleared
    if (event.key === null) {
      // Clearing storage leaves no board key. Adopt the empty board if this tab had one.
      if (seenRev > 0) {
        seenRev = 0;
        onRemote({ board: null, rev: 0, label: "another tab" });
      }
      return;
    }
    readRemote();
  };
  window.addEventListener("storage", onStorage);

  const heartbeat = setInterval(() => touchLabel(writerId, labelNumber), HEARTBEAT_MS);
  const onHide = () => releaseLabel(writerId);
  window.addEventListener("pagehide", onHide);

  return {
    writerId,
    label,
    // Called after a successful save. The storage event already fires in other tabs; the channel
    // adds the tab's name and lets them react without waiting for the event.
    publish(rev) {
      if (Number.isInteger(rev) && rev > seenRev) seenRev = rev;
      try { channel?.postMessage({ writerId, label, rev }); } catch { /* channel closed */ }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(heartbeat);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onHide);
      releaseLabel(writerId);
      try { channel?.close(); } catch { /* already closed */ }
    },
  };
}

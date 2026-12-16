import assert from "node:assert/strict";

// A localStorage/sessionStorage stand-in that behaves like the real one for this app: enumerable
// keys, a length and key(i), and an optional quota failure for the board key.
class Store {
  constructor() { this.data = Object.create(null); }
  get length() { return Object.keys(this.data).length; }
  key(i) { return Object.keys(this.data)[i] ?? null; }
  getItem(k) { return Object.hasOwn(this.data, k) ? this.data[k] : null; }
  setItem(k, v) {
    if (Store.fail && k === "gridplace-board") throw Store.error();
    if (Store.failKeys.has(k)) throw Store.error();
    this.data[k] = String(v);
  }
  removeItem(k) { delete this.data[k]; }
  clear() { this.data = Object.create(null); }
}
Store.fail = false;                 // the board key refuses its write
Store.failKeys = new Set();         // any other key that must refuse too
Store.error = () => Object.assign(new Error("quota"), { name: "QuotaExceededError" });

const listeners = { window: new Map(), document: new Map() };
const add = (map) => (type, fn) => {
  const list = map.get(type) ?? [];
  list.push(fn);
  map.set(type, list);
};
const remove = (map) => (type, fn) => {
  const list = map.get(type) ?? [];
  const i = list.indexOf(fn);
  if (i >= 0) list.splice(i, 1);
};
const fire = (map, type, event = {}) => {
  for (const fn of [...(map.get(type) ?? [])]) fn(event);
};

const localStorage = new Store();
const sessionStorage = new Store();
let reloads = 0;
globalThis.window = {
  localStorage,
  sessionStorage,
  location: { reload() { reloads += 1; } },
  addEventListener: add(listeners.window),
  removeEventListener: remove(listeners.window),
};
globalThis.document = {
  hidden: false,
  addEventListener: add(listeners.document),
  removeEventListener: remove(listeners.document),
};
globalThis.localStorage = localStorage;
globalThis.sessionStorage = sessionStorage;

const S = await import("../src/services/persistence.js");
const B = await import("../src/services/boardFile.js");
delete globalThis.BroadcastChannel;   // exercise the storage-event fallback
const Y = await import("../src/services/syncChannel.js");
const { MAX_NAME_LENGTH } = await import("../src/board/model/limits.js");

const art = { _id: "a", name: "x", tx: 5, ty: 5, px: 0, py: 0, width: 10, height: 10 };
const art2 = { ...art, _id: "b", tx: 6 };
const board = { arts: [art], layout: null, ratio: null };
const DAY = 864e5;
let ok = 0;
const t = (name, fn) => {
  try { fn(); ok++; console.log("ok -", name); }
  catch (error) { console.error("FAIL -", name); throw error; }
};
const realNow = Date.now;
let now = realNow();
Date.now = () => now;

const silence = (fn) => {
  const log = console.error;
  console.error = () => {};
  try { return fn(); } finally { console.error = log; }
};
const seed = (at = now) => {
  S.wipeSaved();
  S.takeSessionNotice();
  localStorage.setItem("gridplace-board", JSON.stringify({ ...board, rev: 1 }));
  localStorage.setItem("gridplace-expires", String(at + S.KEEP_MS));
  S.loadBoard();   // reads the revision the next save must be above
};
const saved = () => JSON.parse(localStorage.getItem("gridplace-board"));

t("first visit creates a 30-day deadline", () => {
  S.wipeSaved();
  S.startSession();
  assert.equal(Number(localStorage.getItem("gridplace-expires")), now + S.KEEP_MS);
});

t("saving a board renews the deadline and writes revision metadata", () => {
  seed();
  now += 2 * DAY;
  assert.equal(S.saveBoard(board), true);
  assert.equal(Number(localStorage.getItem("gridplace-expires")), now + S.KEEP_MS);
  const doc = saved();
  assert.equal(doc.arts.length, 1);
  assert.equal(doc.rev, 2);
  assert.ok(doc.updatedAt >= now);
  assert.equal(S.getSaveState().savedAt, doc.updatedAt, "the drawer's 'last saved' is the written time");
  assert.equal(S.loadBoard().arts.length, 1);
});

t("returning within 24 days keeps data and renews", () => {
  seed();
  now += 24 * DAY;
  S.startSession();
  assert.equal(S.loadBoard().arts.length, 1);
  assert.equal(Number(localStorage.getItem("gridplace-expires")), now + S.KEEP_MS);
  assert.equal(S.takeSessionNotice(), null);
});

t("day 25 warns but keeps the board", () => {
  seed();
  now += 25 * DAY;
  const notice = S.startSession();
  assert.equal(notice.kind, "expiring");
  assert.equal(notice.days, 5);
  assert.equal(S.loadBoard().arts.length, 1);
});

t("day 29 warns with one day left", () => {
  seed();
  now += 29 * DAY;
  const notice = S.startSession();
  assert.equal(notice.kind, "expiring");
  assert.equal(notice.days, 1);
  assert.equal(S.loadBoard().arts.length, 1);
});

t("day 29 and 23 hours still warns, with an hour to go", () => {
  seed();
  now += 29 * DAY + 23 * 3_600_000;
  const notice = S.startSession();
  assert.equal(notice.kind, "expiring");
  assert.equal(notice.days, 1);
  assert.equal(notice.hours, 1);
  assert.equal(S.loadBoard().arts.length, 1);
});

t("exactly 30 days clears the board with a notice", () => {
  seed();
  now += 30 * DAY;
  assert.ok(S.isExpired());
  const notice = S.startSession();
  assert.deepEqual(notice, { kind: "cleared" });
  assert.deepEqual(S.takeSessionNotice(), { kind: "cleared" });
  assert.equal(S.takeSessionNotice(), null);
  assert.equal(localStorage.getItem("gridplace-board"), null);
});

t("30 days and one second clears the board too", () => {
  seed();
  now += 30 * DAY + 1000;
  assert.deepEqual(S.startSession(), { kind: "cleared" });
  assert.equal(S.loadBoard().arts.length, 0);
});

t("mode and sort are saved and loaded", () => {
  S.saveMode("grid");
  S.saveSort("size");
  assert.equal(S.loadMode(), "grid");
  assert.equal(S.loadSort(), "size");
});

t("keep-alive tick renews while the page stays open", () => {
  seed();
  const stop = S.keepAlive();
  now += 5 * DAY;
  fire(listeners.document, "visibilitychange");
  assert.equal(Number(localStorage.getItem("gridplace-expires")), now + S.KEEP_MS);
  assert.equal(S.loadBoard().arts.length, 1);
  stop();
});

t("a device that slept past the deadline wipes and reloads instead of reviving old data", () => {
  seed();
  const before = reloads;
  const stop = S.keepAlive();
  now += 31 * DAY;
  fire(listeners.document, "visibilitychange");
  assert.equal(reloads, before + 1);
  assert.equal(S.loadBoard().arts.length, 0);
  stop();
});

t("a wake-up that clears the board leaves a note for the reloaded page", () => {
  seed();
  const stop = S.keepAlive();
  now += 31 * DAY;
  fire(listeners.document, "visibilitychange");
  assert.equal(sessionStorage.getItem("gridplace-cleared"), "1");
  stop();
  assert.deepEqual(S.startSession(), { kind: "cleared" });
  assert.equal(sessionStorage.getItem("gridplace-cleared"), null);
});

t("corrupt text is quarantined and the board key is left exactly as it was", () => {
  S.wipeSaved();
  S.takeSessionNotice();
  const raw = '{"arts": [';
  localStorage.setItem("gridplace-board", raw);
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  assert.equal(localStorage.getItem("gridplace-board"), raw);
  assert.equal(localStorage.getItem("gridplace-quarantine"), raw);
  assert.equal(S.isQuarantined(), true);
  const report = S.takeLoadReport();
  assert.ok(report.quarantine);
  assert.equal(report.quarantine.errors[0].code, "not-json");
  assert.equal(S.loadBoard().arts.length, 0);
  assert.equal(localStorage.getItem("gridplace-board"), raw);
});

t("a quarantined board is never overwritten by a save", () => {
  const raw = localStorage.getItem("gridplace-board");
  assert.equal(silence(() => S.saveBoard(board)), false);
  assert.equal(localStorage.getItem("gridplace-board"), raw);
  assert.equal(S.getSaveState().blocked, true);
});

t("discarding quarantine is the only path that deletes the raw text", () => {
  S.discardQuarantine();
  assert.equal(localStorage.getItem("gridplace-quarantine"), null);
  assert.equal(localStorage.getItem("gridplace-board"), null);
  assert.equal(S.isQuarantined(), false);
});

t("restoring a fixed quarantine rewrites the board", () => {
  S.wipeSaved();
  const raw = '{"arts": [';
  localStorage.setItem("gridplace-board", raw);
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  localStorage.setItem("gridplace-quarantine", JSON.stringify({ arts: [art, art2], layout: null, ratio: null }));
  const result = S.restoreSavedBoard();
  assert.equal(result.ok, true);
  assert.equal(localStorage.getItem("gridplace-quarantine"), null);
  assert.equal(S.isQuarantined(), false);
  assert.equal(S.loadBoard().arts.length, 2);
});

t("a still-broken quarantine is not written as an empty board", () => {
  S.wipeSaved();
  localStorage.setItem("gridplace-board", "{broken");
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  const result = S.restoreSavedBoard();
  assert.equal(result.ok, false);
  assert.equal(localStorage.getItem("gridplace-board"), "{broken");
});

t("a quota failure keeps the pending document and can be retried", () => {
  seed();
  const raw = localStorage.getItem("gridplace-board");
  Store.fail = true;
  assert.equal(silence(() => S.saveBoard({ arts: [art, art2], layout: null, ratio: null })), false);
  assert.equal(localStorage.getItem("gridplace-board"), raw);
  assert.equal(S.getSaveState().ok, false);
  assert.equal(S.getSaveState().pending, true);
  Store.fail = false;
  assert.equal(S.retrySave(), true);
  assert.equal(S.getSaveState().ok, true);
  assert.equal(saved().arts.length, 2);
});

t("a pagehide flush writes the pending document", () => {
  seed();
  Store.fail = true;
  assert.equal(silence(() => S.saveBoard({ arts: [art2], layout: null, ratio: null })), false);
  Store.fail = false;
  fire(listeners.window, "pagehide");
  assert.equal(saved().arts.length, 1);
  assert.equal(saved().arts[0]._id, "b");
  assert.equal(S.getSaveState().pending, false);
});

t("becoming visible or online retries the pending write", () => {
  seed();
  const stop = S.keepAlive();   // `visibilitychange` is keepAlive's listener, not the flush hooks'
  Store.fail = true;
  assert.equal(silence(() => S.saveBoard({ arts: [art2], layout: null, ratio: null })), false);
  Store.fail = false;
  fire(listeners.window, "online");
  assert.equal(saved().arts[0]._id, "b");

  Store.fail = true;
  assert.equal(silence(() => S.saveBoard({ arts: [art], layout: null, ratio: null })), false);
  Store.fail = false;
  document.hidden = false;
  fire(listeners.document, "visibilitychange");
  assert.equal(saved().arts[0]._id, "a");
  stop();
});

t("the next successful command replaces a failed pending one", () => {
  seed();
  Store.fail = true;
  assert.equal(silence(() => S.saveBoard({ arts: [art2], layout: null, ratio: null })), false);
  Store.fail = false;
  assert.equal(S.saveBoard({ arts: [art], layout: null, ratio: null }), true);
  assert.equal(saved().arts[0]._id, "a");
  assert.equal(S.getSaveState().pending, false);
});

t("another tab's newer board is adopted with its revision", () => {
  S.wipeSaved();
  assert.equal(S.getSaveState().savedAt, null, "a wiped board has no save time");
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art], layout: null, ratio: null, rev: 5 }));
  S.loadBoard();
  const seen = [];
  const sync = Y.startSync({ onRemote: (remote) => seen.push(remote) });
  assert.equal(sync.label, "Tab 1");

  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art, art2], layout: null, ratio: null, rev: 9, updatedAt: now + 5 }));
  fire(listeners.window, "storage", { storageArea: localStorage, key: "gridplace-board" });

  assert.equal(seen.length, 1);
  assert.equal(seen[0].rev, 9);
  assert.equal(seen[0].board.arts.length, 2);
  assert.equal(S.getRev(), 9);
  assert.equal(S.getSaveState().savedAt, now + 5, "the adopted save time follows the other tab's write");
  sync.stop();
});

t("a board saved by another tab is reported through startSync", () => {
  S.wipeSaved();
  const seen = [];
  const sync = Y.startSync({ onRemote: (remote) => seen.push(remote.board.arts.length) });
  S.saveBoard(board);
  fire(listeners.window, "storage", { storageArea: localStorage, key: "gridplace-board" });
  fire(listeners.window, "storage", { storageArea: localStorage, key: "gridplace-mode" });
  assert.deepEqual(seen, [1]);
  sync.stop();
});

t("old sessionStorage board is adopted once", () => {
  S.wipeSaved();
  S.takeSessionNotice();
  sessionStorage.setItem("gridplace-board", JSON.stringify({ arts: [art], layout: null, ratio: 2 }));
  S.startSession();
  assert.equal(S.loadBoard().arts.length, 1);
  assert.equal(sessionStorage.getItem("gridplace-board"), null);
});

t("a stored art with a long name or extra fields is cleaned on load", () => {
  S.wipeSaved();
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [{ ...art, name: "n".repeat(300), extra: 1 }], layout: null, ratio: null }));
  const loaded = S.loadBoard().arts[0];
  assert.equal(loaded.name.length, MAX_NAME_LENGTH);
  assert.equal("extra" in loaded, false);
});

t("only this app's keys are wiped", () => {
  localStorage.setItem("other-app", "keep");
  S.wipeSaved();
  assert.equal(localStorage.getItem("other-app"), "keep");
  assert.equal(localStorage.getItem("gridplace-board"), null);
  assert.equal(localStorage.getItem("gridplace-quarantine"), null);
});

// ---- Phase 1: the cases the suite could not see before

t("visibility is watched once, by keepAlive", () => {
  S.wipeSaved();
  const before = listeners.document.get("visibilitychange")?.length ?? 0;
  S.startSession();
  assert.equal(listeners.document.get("visibilitychange")?.length ?? 0, before, "startSession adds no listener");
  const stop = S.keepAlive();
  assert.equal(listeners.document.get("visibilitychange")?.length ?? 0, before + 1, "keepAlive adds exactly one");
  stop();
  assert.equal(listeners.document.get("visibilitychange")?.length ?? 0, before, "and takes it away again");
});

t("a deadline further away than the window is not trusted", () => {
  S.wipeSaved();
  localStorage.setItem("gridplace-board", JSON.stringify({ ...board, rev: 1 }));
  localStorage.setItem("gridplace-expires", String(now + 400 * DAY));   // the clock moved, not the board
  const notice = S.startSession();
  assert.equal(notice, null, "an impossible deadline never warns");
  assert.equal(Number(localStorage.getItem("gridplace-expires")), now + S.KEEP_MS, "and is renewed from now");
  assert.equal(S.loadBoard().arts.length, 1);
});

t("a second unreadable board does not overwrite the kept quarantine", () => {
  S.wipeSaved();
  localStorage.setItem("gridplace-board", "{first");
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  localStorage.setItem("gridplace-board", "{second");
  S.startSession();
  assert.equal(localStorage.getItem("gridplace-quarantine"), "{first");
  S.discardQuarantine();
});

t("an expired board keeps the quarantine of a different, damaged board", () => {
  S.wipeSaved();
  localStorage.setItem("gridplace-quarantine", "{damaged");
  localStorage.setItem("gridplace-board", JSON.stringify({ ...board, rev: 1 }));
  localStorage.setItem("gridplace-expires", String(now - 1));
  assert.deepEqual(S.startSession(), { kind: "cleared" });
  assert.equal(localStorage.getItem("gridplace-board"), null);
  assert.equal(localStorage.getItem("gridplace-quarantine"), "{damaged", "the quarantine is not the expired board");
  S.discardQuarantine();
});

t("adopting another tab's board does not claim a blocked browser can save", () => {
  seed();
  Store.failKeys.add("gridplace-probe");
  S.startSession();                      // the probe is refused: storage is blocked, not full
  assert.equal(S.getSaveState().blocked, true);
  assert.equal(S.getSaveState().reason, "unavailable");
  S.cancelPending();
  assert.equal(S.getSaveState().blocked, true, "still blocked");
  assert.equal(S.getSaveState().reason, "unavailable", "still the same reason");
  Store.failKeys.clear();
  S.wipeSaved();                          // resets the state for the tests after this one
});

t("a retried save lands above a board another tab wrote meanwhile", () => {
  seed();                                 // rev 1
  Store.fail = true;
  assert.equal(silence(() => S.saveBoard({ arts: [art2], layout: null, ratio: null })), false);
  Store.fail = false;
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art], layout: null, ratio: null, rev: 7 }));
  assert.equal(S.retrySave(), true);
  assert.equal(saved().rev, 8, "the retry is above the newer board, not below it");
  assert.equal(saved().arts[0]._id, "b");
});

t("a normal save bases its revision on storage, not on the cached revision alone", () => {
  seed();                                 // this tab loaded rev 1
  // Another tab writes rev 100, but its storage event has not been delivered to this tab yet.
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art, art2], layout: null, ratio: null, rev: 100, writerId: "other" }));
  assert.equal(S.saveBoard({ arts: [art2], layout: null, ratio: null }), true);
  assert.equal(saved().rev, 101, "the save lands above the unseen rev 100 instead of regressing to rev 2");
  assert.equal(saved().arts[0]._id, "b");
});

t("a board removed in another tab is adopted as an empty board", () => {
  seed();
  const seen = [];
  const sync = Y.startSync({ onRemote: (remote) => seen.push(remote) });
  localStorage.removeItem("gridplace-board");
  fire(listeners.window, "storage", { storageArea: localStorage, key: "gridplace-board", newValue: null });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].board, null);
  sync.stop();
});

t("an equal revision from another writer is adopted, this tab's own echo is not", () => {
  S.wipeSaved();
  const write = (arts, rev, writerId) => JSON.stringify({ arts, layout: null, ratio: null, rev, writerId });
  localStorage.setItem("gridplace-board", write([art], 5, "other"));
  S.loadBoard();
  const seen = [];
  const sync = Y.startSync({ onRemote: (remote) => seen.push(remote) });

  localStorage.setItem("gridplace-board", write([art, art2], 5, "other-2"));
  fire(listeners.window, "storage", { storageArea: localStorage, key: "gridplace-board", newValue: "x" });
  assert.equal(seen.length, 1, "the conflict is adopted");
  assert.equal(seen[0].board.arts.length, 2);

  localStorage.setItem("gridplace-board", write([art], 5, sync.writerId));
  fire(listeners.window, "storage", { storageArea: localStorage, key: "gridplace-board", newValue: "y" });
  assert.equal(seen.length, 1, "this tab's own revision is ignored");
  sync.stop();
});

t("a page restored from the bfcache gets its tab label back", () => {
  S.wipeSaved();
  localStorage.removeItem("gridplace-tab-labels");
  const sync = Y.startSync({ onRemote: () => {} });
  assert.equal(sync.label, "Tab 1");
  assert.equal(JSON.parse(localStorage.getItem("gridplace-tab-labels")).length, 1);

  // pagehide gives the number up; pageshow (a bfcache restore) has to take one again, or this tab is
  // "another tab" in the other tabs' notices for the rest of the session.
  fire(listeners.window, "pagehide", { persisted: true });
  assert.equal(JSON.parse(localStorage.getItem("gridplace-tab-labels")).length, 0);
  fire(listeners.window, "pageshow", { persisted: true });
  assert.equal(JSON.parse(localStorage.getItem("gridplace-tab-labels")).length, 1);
  assert.equal(sync.label, "Tab 1", "the exposed label follows the re-acquired number");
  sync.stop();
});

t("arts the load could not show are kept and held until dismissed", () => {
  S.releaseExcluded();
  S.wipeSaved();
  S.takeSessionNotice();
  const huge = { _id: "big", name: "huge", tx: 1, ty: 1, px: 0, py: 0, width: 5000, height: 10 };
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art, huge], layout: null, ratio: null, rev: 3 }));
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));

  S.startSession();
  assert.equal(S.takeLoadReport().excluded.length, 1);
  assert.equal(S.isHoldingExcluded(), true, "the board is not saved while the list is unseen");
  assert.deepEqual(JSON.parse(localStorage.getItem("gridplace-excluded")).map((entry) => entry.art._id), ["big"]);
  assert.equal(saved().arts.length, 2, "nothing was saved over the arts that could not load");

  // A board saved without the art (another tab, or after a dismissal) still has the kept copy, so the
  // next visit shows the same list instead of pretending nothing is missing.
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art], layout: null, ratio: null, rev: 4 }));
  S.startSession();
  assert.equal(S.takeLoadReport().excluded.length, 1);

  S.releaseExcluded();
  assert.equal(S.isHoldingExcluded(), false);
  assert.equal(localStorage.getItem("gridplace-excluded"), null);
  S.wipeSaved();
});

t("the excluded hold never outlives the report that justifies it (missing board + discard)", () => {
  S.releaseExcluded();
  S.wipeSaved();
  S.takeSessionNotice();
  const huge = { _id: "big", name: "huge", tx: 2, ty: 1, px: 0, py: 0, width: 5000, height: 10 };
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art, huge], layout: null, ratio: null, rev: 3 }));
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  assert.equal(S.isHoldingExcluded(), true);
  // Board removed meanwhile: the next read finds nothing excluded, so nothing may stay held --
  // a stale hold would block every later save with no dialog to dismiss it.
  localStorage.removeItem("gridplace-board");
  S.loadBoard();
  assert.equal(S.takeLoadReport().excluded.length, 0);
  assert.equal(S.isHoldingExcluded(), false);

  // Same invariant through discardQuarantine.
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art, huge], layout: null, ratio: null, rev: 4 }));
  S.startSession();
  assert.equal(S.isHoldingExcluded(), true);
  S.discardQuarantine();
  assert.equal(S.isHoldingExcluded(), false);
  S.releaseExcluded();
  S.wipeSaved();
});

t("restoring a board arms the excluded hold without needing a reload", () => {
  S.releaseExcluded();
  S.wipeSaved();
  S.takeSessionNotice();
  const huge = { _id: "big", name: "huge", tx: 2, ty: 1, px: 0, py: 0, width: 5000, height: 10 };
  localStorage.setItem("gridplace-quarantine", JSON.stringify({ arts: [art, huge], layout: null, ratio: null, rev: 3 }));
  const restored = S.restoreSavedBoard();
  assert.equal(restored.ok, true);
  assert.equal(S.takeLoadReport().excluded.length, 1);
  assert.equal(S.isHoldingExcluded(), true, "the restored board's excluded arts are held like a loaded board's");
  assert.ok(localStorage.getItem("gridplace-excluded") !== null, "the raw copy is kept");
  S.releaseExcluded();
  S.wipeSaved();
});

t("a board-relative exclusion reason survives in the kept copy", () => {
  S.releaseExcluded();
  S.wipeSaved();
  S.takeSessionNotice();
  const many = Array.from({ length: 101 }, (_, i) => ({ _id: `m${i}`, name: `m${i}`, tx: i, ty: 0, px: 0, py: 0, width: 10, height: 10 }));
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: many, layout: null, ratio: null, rev: 1 }));
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  assert.equal(S.takeLoadReport().excluded[0].reason, "board-full");
  const kept = JSON.parse(localStorage.getItem("gridplace-excluded"));
  assert.equal(kept[0].reason, "board-full", "the reason is stored with the kept copy");
  assert.equal(kept[0].art._id, "m100");

  // The board in storage no longer holds the 101st art, but the kept copy is still undismissed:
  // the reason is board-relative, so re-parsing the copy alone would call it valid and lose it.
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [many[0]], layout: null, ratio: null, rev: 2 }));
  S.startSession();
  const report = S.takeLoadReport();
  assert.equal(report.excluded.length, 1);
  assert.equal(report.excluded[0].reason, "board-full");
  S.releaseExcluded();
  S.wipeSaved();
});

t("a legacy kept copy (raw arts, no reasons) still loads by re-deriving exclusions", () => {
  S.releaseExcluded();
  S.wipeSaved();
  S.takeSessionNotice();
  const huge = { _id: "big", name: "huge", tx: 1, ty: 1, px: 0, py: 0, width: 5000, height: 10 };
  localStorage.setItem("gridplace-excluded", JSON.stringify([huge]));
  localStorage.setItem("gridplace-board", JSON.stringify({ arts: [art], layout: null, ratio: null, rev: 1 }));
  localStorage.setItem("gridplace-expires", String(now + S.KEEP_MS));
  S.startSession();
  const report = S.takeLoadReport();
  assert.equal(report.excluded.length, 1);
  assert.equal(report.excluded[0].reason, "too-large");
  S.releaseExcluded();
  S.wipeSaved();
});

t("an old sessionStorage key whose write was refused is not deleted", () => {
  S.wipeSaved();
  sessionStorage.setItem("gridplace-board", JSON.stringify({ arts: [art], layout: null, ratio: 2 }));
  Store.failKeys.add("gridplace-board");
  silence(() => S.startSession());
  Store.failKeys.clear();
  assert.notEqual(sessionStorage.getItem("gridplace-board"), null, "the only copy is still there");
  S.startSession();
  assert.equal(S.loadBoard().arts.length, 1);
  assert.equal(sessionStorage.getItem("gridplace-board"), null, "adopted, so it may go");
});

t("a download puts its anchor in the document", () => {
  const calls = [];
  const realCreate = globalThis.document.createElement;
  const realBody = globalThis.document.body;
  globalThis.document.createElement = (tag) => ({
    tagName: tag.toUpperCase(),
    click() { calls.push("click"); },
    remove() { calls.push("remove"); },
  });
  globalThis.document.body = { append(node) { calls.push(`append:${node.tagName}`); } };
  const realBlob = globalThis.Blob;
  globalThis.Blob = class { constructor() {} };
  globalThis.URL.createObjectURL = () => "blob:test";
  globalThis.URL.revokeObjectURL = () => {};
  try {
    B.downloadJson("{}", "board.json");
  } finally {
    globalThis.document.createElement = realCreate;
    globalThis.document.body = realBody;
    globalThis.Blob = realBlob;
    // `revokeObjectURL` stays stubbed: the download revokes its URL on a timer, after this test ends.
  }
  assert.deepEqual(calls, ["append:A", "click", "remove"]);
});

t("an unreadable expiry key with a board renews the deadline with a notice, never immortal", () => {
  seed();
  localStorage.setItem("gridplace-expires", "garbage");
  S.startSession();
  assert.deepEqual(S.takeSessionNotice(), { kind: "renewed" });
  assert.equal(S.loadBoard().arts.length, 1, "the board itself is untouched");
  const renewed = Number(localStorage.getItem("gridplace-expires"));
  assert.ok(Math.abs(renewed - (now + S.KEEP_MS)) < 5000, "a fresh 30-day deadline was written");
});

t("re-reading a board notifies save-state listeners of the new savedAt", () => {
  seed();
  const seen = [];
  const off = S.subscribeSaveState((state) => seen.push(state.savedAt));
  localStorage.setItem("gridplace-board", JSON.stringify({ ...board, rev: 9, updatedAt: 1234567890000 }));
  S.loadBoard();
  off();
  assert.ok(seen.includes(1234567890000), `listeners saw the adopted savedAt (got ${JSON.stringify(seen)})`);
});

t("a quota refusal under a non-Chromium error name still reports as quota", () => {
  seed();
  const originalError = Store.error;
  Store.error = () => Object.assign(new Error("The storage is full"), { name: "NS_ERROR_DOM_QUOTA_REACHED" });
  Store.fail = true;
  try {
    assert.equal(silence(() => S.saveBoard(board)), false);
    assert.equal(S.getSaveState().reason, "quota");
  } finally {
    Store.fail = false;
    Store.error = originalError;
  }
});

t("the pending document is readable while its write is refused, and clears on success", () => {
  seed();
  assert.equal(S.getPendingDocument(), null);
  Store.fail = true;
  try {
    assert.equal(silence(() => S.saveBoard({ arts: [art2], layout: null, ratio: null })), false);
    const pending = S.getPendingDocument();
    assert.equal(pending.arts[0]._id, "b", "the crash-screen backup can reach the unsaved board");
  } finally {
    Store.fail = false;
  }
  assert.equal(S.retrySave(), true);
  assert.equal(S.getPendingDocument(), null);
});

console.log(ok, "storage tests passed");

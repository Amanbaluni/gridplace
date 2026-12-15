import assert from "node:assert/strict";

// The back stack is a browser singleton (history has one popstate stream), so the test builds a small
// fake window/history around it and imports the module after the globals exist.

const windowListeners = { popstate: [], keydown: [], pageshow: [] };
const stack = [{ state: null }];
let index = 0;
let backCalls = 0;
let pendingPops = 0;
let silentBack = false;   // a back() that produces no popstate at all

function popNow() {
  if (index <= 0) return;
  index -= 1;
  for (const fn of windowListeners.popstate) fn();
}

globalThis.window = {
  addEventListener(type, fn) { windowListeners[type]?.push(fn); },
};
globalThis.history = {
  get state() { return stack[index].state; },
  pushState(state) { stack.length = index + 1; stack.push({ state }); index += 1; },
  replaceState(state) { stack[index] = { state }; },
  back() {
    backCalls += 1;
    if (silentBack) { index = Math.max(0, index - 1); return; }   // the entry is popped but no popstate is sent
    pendingPops += 1;
  },
};
const flushBack = () => { while (pendingPops > 0) { pendingPops -= 1; popNow(); } };
const pressBack = () => { globalThis.history.back(); flushBack(); };
const showPage = () => { for (const fn of windowListeners.pageshow) fn({ persisted: true }); };

function escapeEvent(extra = {}) {
  return {
    key: "Escape", defaultPrevented: false, ctrlKey: false, metaKey: false, altKey: false,
    prevented: 0, stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopImmediatePropagation() { this.stopped += 1; },
    ...extra,
  };
}
const pressEsc = (extra) => {
  const event = escapeEvent(extra);
  for (const fn of windowListeners.keydown) fn(event);
  return event;
};

// A reload can leave the guard of a closed layer behind: the module should clean it up at import.
stack[index] = { state: { gridplace: "back-guard" } };
const { openLayer } = await import("../src/utils/backStack.js");

console.log("== back stack ==");
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const depth = () => index + 1;
const guards = () => stack.slice(0, index + 1).filter((entry) => entry?.state?.gridplace === "back-guard").length;

check("a guard left in history by a reload is cleaned up on import", () => {
  assert.equal(history.state, null);
  assert.equal(depth(), 1);
});

check("one guard covers every open layer", () => {
  const removeA = openLayer(() => {});
  const removeB = openLayer(() => {});
  assert.equal(depth(), 2);
  assert.equal(guards(), 1);
  // tidy up so later checks start from no layers
  removeA(); flushBack(); removeB(); flushBack();
  assert.equal(guards(), 0);
});

check("Back closes the newest layer, then the older one, and re-pushes the guard in between", () => {
  const calls = [];
  openLayer(() => calls.push("A"));
  openLayer(() => calls.push("B"));
  pressBack();
  assert.deepEqual(calls, ["B"]);
  assert.equal(guards(), 1, "the guard is re-pushed while A is still open");
  pressBack();
  assert.deepEqual(calls, ["B", "A"]);
  assert.equal(guards(), 0);
  assert.equal(depth(), 1);
});

check("Esc closes exactly the newest layer and removes the guard with one history.back", () => {
  const calls = [];
  openLayer(() => calls.push("older"));
  const removeTop = openLayer(() => calls.push("top"));
  const before = backCalls;

  const event = pressEsc();
  assert.equal(event.prevented, 1);
  assert.equal(event.stopped, 1, "the board's own Esc handler never sees this key");
  assert.deepEqual(calls, ["top"]);
  assert.equal(backCalls, before, "the guard stays for the older layer, so no back() is needed");
  assert.equal(guards(), 1, "the older layer keeps its guard");

  // The layer was closed by Esc; the app's later remove() must be a no-op.
  const backs = backCalls;
  removeTop();
  assert.equal(backCalls, backs, "no second back() that would leave the page");

  pressEsc();
  assert.equal(backCalls, before + 1, "closing the last layer removes the guard with one back()");
  flushBack();
  assert.deepEqual(calls, ["top", "older"]);
  assert.equal(guards(), 0);
  assert.equal(depth(), 1);
});

check("closing the last layer from the app calls back() once and no more", () => {
  const remove = openLayer(() => {});
  const before = backCalls;
  remove();
  assert.equal(backCalls, before + 1);
  remove();
  assert.equal(backCalls, before + 1, "a second remove() must not call back() again");
  flushBack();
  assert.equal(guards(), 0);
});

check("a layer opened while back() is still on its way gets its guard after the pop", () => {
  const removeC = openLayer(() => {});
  removeC();                                 // waiting = true, back() queued
  let closedD = 0;
  const removeD = openLayer(() => { closedD += 1; });
  assert.equal(pendingPops, 1, "no second history entry is pushed while one back() is pending");
  flushBack();
  assert.equal(guards(), 1, "the popstate listener pushes the guard for the new layer");

  const before = backCalls;
  pressBack();
  assert.equal(closedD, 1);
  assert.equal(guards(), 0);
  assert.equal(backCalls, before + 1);
  removeD();
  assert.equal(backCalls, before + 1);
});

check("Esc with no open layers and modified Esc do nothing", () => {
  assert.equal(pressEsc().prevented, 0);

  const remove = openLayer(() => {});
  assert.equal(pressEsc({ ctrlKey: true }).prevented, 0);
  assert.equal(pressEsc({ altKey: true }).prevented, 0);
  assert.equal(pressEsc({ defaultPrevented: true }).prevented, 0);
  // The layer is still open and still closes with a plain Esc.
  assert.equal(pressEsc().prevented, 1);
  flushBack();
  assert.equal(guards(), 0);
  remove();
});

check("a back() that never answers cannot latch the mechanism for the session", () => {
  // An app-closed layer asks history.back(), but the browser produces no popstate (no previous entry,
  // or the guard was replaced). `waiting` used to stay set: the next Back press was taken for the
  // missing answer, and no new guard was ever pushed.
  silentBack = true;
  openLayer(() => {})();          // the layer removes itself; its back() is never answered
  assert.equal(pendingPops, 0, "no popstate is on its way");
  silentBack = false;

  showPage();                     // the page is shown again (a bfcache restore, or a reload)

  let closed = 0;
  const remove = openLayer(() => { closed += 1; });
  assert.equal(guards(), 1, "a new layer gets its guard again");
  pressBack();
  assert.equal(closed, 1, "Back closes the layer instead of being swallowed");
  assert.equal(guards(), 0);
  remove();
  assert.equal(guards(), 0);
});

console.log(`\n${passed} back-stack checks passed`);

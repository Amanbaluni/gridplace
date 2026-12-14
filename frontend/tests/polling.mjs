import assert from "node:assert/strict";
import { createVersionStore } from "../src/hooks/useTileVersion.js";
import { createNearScreen } from "../src/hooks/useNearScreen.js";
import { REFRESH_MS, versionFor } from "../src/services/tileRefresh.js";

console.log("== tile version store ==");
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

function versionHarness() {
  let now = 2_000_000;
  let timerFn = null;
  let started = 0;
  let stopped = 0;
  let hidden = false;
  let watch = null;
  let unwatched = 0;
  const store = createVersionStore({
    now: () => now,
    start: (fn) => { timerFn = fn; started += 1; return 1; },
    stop: () => { stopped += 1; timerFn = null; },
    isHidden: () => hidden,
    watchVisibility: (fn) => { watch = fn; return () => { unwatched += 1; }; },
  });
  return {
    store,
    advance: (ms) => { now += ms; },
    tick: () => timerFn?.(),
    show: () => { hidden = false; watch?.(); },
    hide: () => { hidden = true; },
    counts: () => ({ started, stopped, unwatched }),
  };
}

check("one interval and one visibility listener are shared by every art", () => {
  const h = versionHarness();
  const offA = h.store.subscribe("a", () => {});
  const offB = h.store.subscribe("b", () => {});
  const offA2 = h.store.subscribe("a", () => {});
  assert.deepEqual(h.counts(), { started: 1, stopped: 0, unwatched: 0 });
  offA(); offA2(); offB();
  assert.deepEqual(h.counts(), { started: 1, stopped: 1, unwatched: 1 });
  assert.equal(h.store.size(), 0);
});

check("a listener fires once per interval, not on every tick", () => {
  const h = versionHarness();
  let calls = 0;
  const off = h.store.subscribe("art-7", () => { calls += 1; });
  h.store.update();
  assert.equal(calls, 0, "same version: no update");
  h.advance(REFRESH_MS);
  h.tick();
  assert.equal(calls, 1);
  h.tick();
  assert.equal(calls, 1, "ticking again inside the same version says nothing");
  h.advance(REFRESH_MS);
  h.tick();
  assert.equal(calls, 2);
  assert.equal(versionFor("art-7", 2_000_000 + 2 * REFRESH_MS), versionFor("art-7", 2_000_000) + 2);
  off();
});

check("every listener on the same art hears the change", () => {
  const h = versionHarness();
  const heard = [];
  const off1 = h.store.subscribe("art-1", () => heard.push(1));
  const off2 = h.store.subscribe("art-1", () => heard.push(2));
  h.advance(REFRESH_MS);
  h.tick();
  assert.deepEqual(heard, [1, 2]);
  off1(); off2();
});

check("a hidden tab skips the tick and catches up when shown again", () => {
  const h = versionHarness();
  let calls = 0;
  const off = h.store.subscribe("art-3", () => { calls += 1; });
  h.hide();
  h.advance(3 * REFRESH_MS);
  h.tick();
  assert.equal(calls, 0, "no refresh while hidden");
  h.show();
  assert.equal(calls, 1, "becoming visible updates at once");
  off();
});

console.log("\n== near-screen observers ==");

class FakeObserver {
  static instances = [];
  constructor(callback, options) {
    this.callback = callback;
    this.rootMargin = options.rootMargin;
    this.targets = new Set();
    this.disconnected = false;
    FakeObserver.instances.push(this);
  }
  observe(el) { this.targets.add(el); }
  unobserve(el) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); this.disconnected = true; }
  fire(isIntersecting) {
    this.callback([...this.targets].map((target) => ({ target, isIntersecting })));
  }
}

check("one near observer (25% margin) and one on-screen observer are created and shared", () => {
  FakeObserver.instances = [];
  const store = createNearScreen({ Observer: FakeObserver });
  const el1 = {}, el2 = {};
  const stop1 = store.observe(el1, () => {});
  const stop2 = store.observe(el2, () => {});
  assert.equal(FakeObserver.instances.length, 2);
  const [near, screen] = FakeObserver.instances;
  assert.equal(near.rootMargin, "25%");
  assert.equal(screen.rootMargin, "0px");
  assert.equal(near.targets.size, 2);
  assert.equal(screen.targets.size, 2);
  stop1(); stop2();
});

check("levels go 0 -> 1 (near) -> 2 (on screen) -> 1 -> 0", () => {
  FakeObserver.instances = [];
  const store = createNearScreen({ Observer: FakeObserver });
  const seen = [];
  const stop = store.observe({}, (level) => seen.push(level));
  const [near, screen] = FakeObserver.instances;
  near.fire(true);
  screen.fire(true);
  screen.fire(false);
  near.fire(false);
  assert.deepEqual(seen, [1, 2, 1, 0]);
  stop();
});

check("the observers are dropped once the last art stops watching", () => {
  FakeObserver.instances = [];
  const store = createNearScreen({ Observer: FakeObserver });
  const stop = store.observe({}, () => {});
  const [near, screen] = FakeObserver.instances;
  assert.equal(store.size(), 1);
  stop();
  assert.equal(store.size(), 0);
  assert.equal(near.disconnected, true);
  assert.equal(screen.disconnected, true);
  // A later subscriber gets fresh observers.
  const stopAgain = store.observe({}, () => {});
  assert.equal(FakeObserver.instances.length, 4);
  stopAgain();
});

check("no observer and no element are both harmless", () => {
  const none = createNearScreen({ Observer: undefined });
  const stop = none.observe({}, () => {});
  stop();
  assert.equal(none.size(), 0);
  const withObserver = createNearScreen({ Observer: FakeObserver });
  const stopNull = withObserver.observe(null, () => {});
  stopNull();
  assert.equal(withObserver.size(), 0);
});

console.log(`\n${passed} polling checks passed`);

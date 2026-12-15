import assert from "node:assert/strict";
import { createWorkQueue } from "../src/utils/workQueue.js";

// The queue has no browser dependency: a fake clock and a fake scheduler drive it, so slicing,
// ordering, holds and failures are checked without waiting for real timers.

function harness({ sliceMs = 6 } = {}) {
  let time = 0;
  let timers = [];
  let nextId = 1;
  const queue = createWorkQueue({
    sliceMs,
    now: () => time,
    schedule: (run, ms) => { timers.push({ id: nextId++, at: time + ms, run }); return nextId; },
  });
  const advanceTo = (target) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const timer = timers[0];
      if (!timer || timer.at > target) break;
      timers.shift();
      time = timer.at;
      timer.run();
    }
    time = target;
  };
  return { queue, advanceTo, tick: (ms = 0) => (time += ms), timers: () => timers.length, now: () => time };
}

console.log("== work queue ==");
let passed = 0, failed = 0;
// Every check is awaited: an async check that rejects used to print `ok` before it ran, and a check
// whose promise never settled counted as a pass. The suite must fail on the first broken assertion.
const check = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL - ${name}`);
    console.error(`  ${error?.message ?? error}`);
  }
};

await check("jobs run in the order they were queued", () => {
  const { queue, advanceTo } = harness();
  const order = [];
  queue.enqueue(() => order.push("a"));
  queue.enqueue(() => order.push("b"));
  queue.enqueue(() => order.push("c"));
  advanceTo(10);
  assert.deepEqual(order, ["a", "b", "c"]);
});

await check("a slice stops after its budget and the rest waits for the next turn", () => {
  const { queue, advanceTo, tick } = harness({ sliceMs: 6 });
  const order = [];
  for (const name of ["a", "b", "c", "d"]) {
    queue.enqueue(() => { order.push(name); tick(4); });   // 4 ms per job
  }
  advanceTo(0);                                             // one slice: a then b; c would pass 6 ms
  assert.deepEqual(order, ["a", "b"], "only the jobs that fit in 6 ms ran");
  assert.equal(queue.pendingWork(), 2);
  advanceTo(100);                                           // later turns drain the queue
  assert.deepEqual(order, ["a", "b", "c", "d"]);
  assert.equal(queue.pendingWork(), 0);
});

await check("a failing job is reported but the rest still run", () => {
  const { queue, advanceTo } = harness();
  const realError = console.error;
  const errors = [];
  console.error = (error) => errors.push(error.message);
  try {
    const order = [];
    queue.enqueue(() => order.push("first"));
    queue.enqueue(() => { throw new Error("boom"); });
    queue.enqueue(() => order.push("last"));
    advanceTo(10);
    assert.deepEqual(order, ["first", "last"]);
    assert.deepEqual(errors, ["boom"]);
  } finally {
    console.error = realError;
  }
});

await check("holdWork keeps background jobs off the screen while something moves", () => {
  const { queue, advanceTo, now } = harness();
  const order = [];
  queue.holdWork(50);                    // a pan starts at t = 0
  queue.enqueue(() => order.push("paint"));
  advanceTo(49);
  assert.deepEqual(order, [], "nothing runs during the hold");
  advanceTo(50);
  assert.deepEqual(order, ["paint"], "the job runs once the hold expires");
  assert.equal(now(), 50);
});

await check("a hold pushed forward while waiting waits for the later deadline", () => {
  const { queue, advanceTo } = harness();
  const order = [];
  queue.enqueue(() => order.push("first"));
  advanceTo(0);                          // first job had its turn
  queue.holdWork(30);
  queue.enqueue(() => order.push("held"));
  advanceTo(10);
  queue.holdWork(50);                    // another gesture at t = 10: deadline moves to 60
  advanceTo(59);
  assert.deepEqual(order, ["first"]);
  advanceTo(60);
  assert.deepEqual(order, ["first", "held"]);
});

await check("a hold requested mid-slice defers the remaining jobs", () => {
  // Board.jsx asks for a hold from inside a job (a gesture started while the queue was busy), so the
  // check has to happen between jobs, not only at the top of the slice.
  const { queue, advanceTo, tick } = harness({ sliceMs: 6 });
  const order = [];
  queue.enqueue(() => { order.push("a"); tick(4); queue.holdWork(30); });   // hold until t = 34
  queue.enqueue(() => order.push("b"));
  advanceTo(0);
  assert.deepEqual(order, ["a"], "the hold stopped the slice before the second job");
  assert.equal(queue.pendingWork(), 1);
  advanceTo(33);
  assert.deepEqual(order, ["a"], "nothing runs while the hold lasts");
  advanceTo(34);
  assert.deepEqual(order, ["a", "b"]);
  assert.equal(queue.pendingWork(), 0);
});

await check("waitForTurn resolves only when the caller's turn comes", async () => {
  const { queue, advanceTo } = harness();
  const order = [];
  const first = queue.waitForTurn().then(() => order.push("turn"));
  const second = queue.waitForTurn().then(() => order.push("second"));
  advanceTo(10);
  await Promise.all([first, second]);
  assert.deepEqual(order, ["turn", "second"]);
});

await check("an idle queue leaves no timer behind", () => {
  const { queue, advanceTo, timers } = harness();
  queue.enqueue(() => {});
  advanceTo(10);
  assert.equal(queue.pendingWork(), 0);
  assert.equal(timers(), 0, "no scheduled wake-up once the queue is empty");
  advanceTo(1000);
  assert.equal(timers(), 0);
});

console.log(`\n${passed} queue checks passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exitCode = 1;

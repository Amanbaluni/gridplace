// A queue that runs small jobs a few milliseconds at a time, so that dozens of arts redrawing at
// once (first load, or the live tiles refreshing) never freeze the page for a long moment.

const SLICE_MS = 6;
const jobs = [];
let scheduled = false;

// Background jobs (comparing pictures, painting arts) wait while something is moving on screen,
// so they never land in the middle of a zoom or pan: each call pushes the waiting-time forward.
let holdUntil = 0;
export function holdWork(ms = 250) {
  holdUntil = Math.max(holdUntil, performance.now() + ms);
}

function run() {
  scheduled = false;
  const wait = holdUntil - performance.now();
  if (wait > 0) { scheduled = true; setTimeout(run, wait); return; }
  const start = performance.now();
  while (jobs.length && performance.now() - start < SLICE_MS) {
    try { jobs.shift()(); } catch (error) { console.error(error); }
  }
  if (jobs.length) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(run, 0);
}

// Runs `job` later, in its turn.
export function enqueue(job) {
  jobs.push(job);
  schedule();
}

// A promise that resolves when it is this caller's turn.
export const waitForTurn = () => new Promise((resolve) => enqueue(resolve));

// How many jobs are still waiting. Not used by the app: the tracker test waits for this to reach zero
// before deciding that every comparison finished, instead of guessing with a timeout.
export const pendingWork = () => jobs.length;

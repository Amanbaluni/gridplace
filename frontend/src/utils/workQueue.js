// A queue that runs small jobs a few milliseconds at a time, so that dozens of arts redrawing at
// once (first load, or the live tiles refreshing) never freeze the page for a long moment.
//
// The state lives in `createWorkQueue()` rather than at module level, so tests can run their own
// queue with fake timers and the app's shared one is just the default instance below.

export function createWorkQueue({
  sliceMs = 6,
  now = () => performance.now(),
  schedule = (run, ms) => setTimeout(run, ms),
} = {}) {
  const jobs = [];
  let scheduled = false;

  // Background jobs (comparing pictures, painting arts) wait while something is moving on screen,
  // so they never land in the middle of a zoom or pan: each call pushes the waiting-time forward.
  let holdUntil = 0;
  function holdWork(ms = 250) {
    holdUntil = Math.max(holdUntil, now() + ms);
  }

  function run() {
    scheduled = false;
    const wait = holdUntil - now();
    if (wait > 0) { scheduled = true; schedule(run, wait); return; }
    const start = now();
    while (jobs.length && now() - start < sliceMs) {
      try { jobs.shift()(); } catch (error) { console.error(error); }
      // A job can start a gesture (`holdWork`) halfway through a slice; the rest of the slice must
      // wait for it rather than land in the middle of a pan or zoom.
      if (holdUntil > now()) break;
    }
    if (jobs.length) kick();
  }

  function kick() {
    if (scheduled) return;
    scheduled = true;
    schedule(run, 0);
  }

  // Runs `job` later, in its turn.
  function enqueue(job) {
    jobs.push(job);
    kick();
  }

  // A promise that resolves when it is this caller's turn.
  const waitForTurn = () => new Promise((resolve) => enqueue(resolve));

  // How many jobs are still waiting. Not used by the app: the tracker test waits for this to reach
  // zero before deciding that every comparison finished, instead of guessing with a timeout.
  const pendingWork = () => jobs.length;

  return { enqueue, waitForTurn, holdWork, pendingWork };
}

const shared = createWorkQueue();

export const enqueue = shared.enqueue;
export const waitForTurn = shared.waitForTurn;
export const holdWork = shared.holdWork;
export const pendingWork = shared.pendingWork;

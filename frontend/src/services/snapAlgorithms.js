// Snap algorithm ids, kept dependency-free so light importers (the snapped
// store's staleness check) don't pull the snap engine into the main bundle.
// The generators themselves live in templateSnap.js (lazy-loaded with stats).

export const SNAP_ALGORITHMS = { LAB: "lab-v1", WPLACE: "wplace-v1" };
export const DEFAULT_SNAP_ALGORITHM = SNAP_ALGORITHMS.LAB;

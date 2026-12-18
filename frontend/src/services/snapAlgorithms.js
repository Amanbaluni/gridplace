// Snap algorithm ids, kept dependency-free so light importers (the snapped
// store's staleness check) don't pull the snap engine into the main bundle.
// The generators themselves live in templateSnap.js (lazy-loaded with stats).

export const SNAP_ALGORITHMS = { LAB: "lab-v1", WPLACE: "wplace-v1" };
// Default flipped to wplace-v1 after live measurement on the owner's photo
// template: of painted pixels, lab-v1 counted 56% correct vs wplace-v1 88%
// (art painted following the dithered overlay). Cost is ~8.6 s one-time per
// 2048x1024 art, chunked in the background at import. See art-stats.md.
export const DEFAULT_SNAP_ALGORITHM = SNAP_ALGORITHMS.WPLACE;

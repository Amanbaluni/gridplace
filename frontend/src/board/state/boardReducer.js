import { artPixels, isValidArt, splitByRoom } from "../../utils/artValidation.js";
import { planAdditions, sameSpot } from "../../utils/artDuplicates.js";
import { DEFAULT_BOARD_RATIO, computeRects, saneRatio } from "../model/layout/trees.js";
import { insertAll } from "../model/layout/packing.js";
import { reconcile } from "../model/layout/reconcile.js";
import { parseTree, tidyTree } from "../model/layout/refit.js";
import { MAX_ART_SIDE, MAX_BOARD_ARTS, MAX_BOARD_PIXELS, MAX_ID_LENGTH } from "../model/limits.js";
import { formatMemory, projectMemory } from "../model/memory.js";

export const HISTORY = 30;   // how many steps Ctrl+Z can go back

// What each undoable change is called. `freeOnly` marks changes to the free layout alone: they stay
// invisible while another arrangement is showing, so undoing one there needs to say what happened.
export const STEPS = {
  add: { label: "Add arts" },
  remove: { label: "Delete art", restores: true },
  layout: { label: "Move / resize", freeOnly: true },
  tidy: { label: "Tidy", freeOnly: true },
  clear: { label: "Delete all", restores: true },
  replaced: { label: "Board replaced" },
};

// A fresh id that does not collide with any id already taken (the board's arts plus the ones
// already assigned in this batch). Date+random collisions are unlikely but not impossible, and a
// collision would make one of the two arts invisible in the id-keyed free layout, so retry.
export const createArtId = (taken) => {
  let id;
  do { id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; } while (taken?.has(id));
  return id;
};

// The board is { arts, home, homeRatio }. `home` is the free layout exactly as it was last made, and
// `homeRatio` the window shape (width / height) it was made for. When the window changes shape the
// layout that is SHOWN is worked out from `home` (see useBoard); `home` itself only changes when the
// user does something (drag, resize, add, remove, tidy).
export function buildBoard({ arts, layout, ratio }, viewportRatio) {
  const homeRatio = layout ? (ratio ?? DEFAULT_BOARD_RATIO) : viewportRatio;
  const home = reconcile(parseTree(layout), arts, homeRatio);
  return { arts, home, homeRatio };
}

// How much of the board the layout fills. Rects are fractions of the board's width / height, so
// `w * h` is already the fraction of the whole board, whatever shape the board has.
export function coverage(tree) {
  let used = 0;
  for (const r of computeRects(tree).values()) used += r.w * r.h;
  return Math.min(1, used);
}

const totalPixels = (arts) => arts.reduce((total, art) => total + artPixels(art), 0);

// Adds arts that have already been named and planned. Everything is checked again against the board
// passed in, not the board the caller planned against, so a fast sequence of adds or a remote tab's
// write can never push the board past its count, pixel or side limits (R6).
export function addToBoard(board, items, { restore } = {}) {
  const current = board;
  let count = current.arts.length;
  let pixels = totalPixels(current.arts);
  const fresh = [];
  // The free layout is keyed by _id: a second art with an existing id would be counted in arts
  // and pixels yet own no rect, invisible in free mode. Uniqueness is a board invariant, so it is
  // enforced here at the single commit point, against the board and the batch alike.
  const ids = new Set(current.arts.map((other) => other._id));

  for (const art of items) {
    if (!isValidArt(art)) continue;   // defensive: callers validate too
    if (art.width > MAX_ART_SIDE || art.height > MAX_ART_SIDE) continue;
    if (ids.has(art._id)) continue;
    if (count >= MAX_BOARD_ARTS || pixels + artPixels(art) > MAX_BOARD_PIXELS) continue;
    if (current.arts.some((other) => sameSpot(other, art)) || fresh.some((other) => sameSpot(other, art))) continue;
    fresh.push(art);
    ids.add(art._id);
    count++;
    pixels += artPixels(art);
  }
  if (!fresh.length) return current;

  const arts = [...current.arts, ...fresh];
  const restoring = restore?.layout && !current.arts.length;
  const ratio = restoring ? (restore.ratio ?? current.homeRatio) : current.homeRatio;
  const home = restoring
    ? reconcile(parseTree(restore.layout), arts, ratio)
    : reconcile(current.home, arts, ratio);
  return { ...current, arts, home, homeRatio: ratio };
}

// Planning half of an add, as a pure function of the board (extracted from useBoard.addArts so
// it is Node-testable): validates placement, skips same-spot duplicates, numbers renamed arts,
// assigns unique ids (reusing caller ids only on an empty-board restore whose layout knows them),
// applies the room caps and the whole-batch memory guard. Throws — planning nothing — when an art
// cannot be placed or the projected committed cost exceeds the device limit; the caller commits
// `fresh` through addToBoard, which re-checks everything at commit time.
export function planBoardAdditions(board, newArts, restore, deviceClass, snapSources) {
  if (!newArts.every((art) => isValidArt({ ...art, _id: "new" }))) throw new Error("An art can't be placed on the canvas.");
  const plan = planAdditions(board.arts, newArts);
  const reuseIds = !board.arts.length && !!restore?.layout;   // the saved layout knows the arts by id
  // Ids are assigned against everything already taken (the board plus this batch). A caller id
  // is only reused when it is itself valid and free; otherwise a fresh unique one is minted, so
  // every candidate can actually commit — the count reported is then the count added.
  const taken = new Set(board.arts.map((other) => other._id));
  // snapSources is an opaque caller-owned parallel array (aligned with newArts):
  // it is carried through aligned with `fresh` below and never inspected here.
  const built = newArts
    .map((art, i) => {
      if (plan[i].duplicateOf) return null;
      const reusable = reuseIds && typeof art._id === "string" && art._id && art._id.length <= MAX_ID_LENGTH && !taken.has(art._id);
      const id = reusable ? art._id : createArtId(taken);
      taken.add(id);
      return { art: { ...art, name: plan[i].finalName, _id: id }, snapSource: snapSources?.[i] ?? null };
    })
    .filter(Boolean);
  const candidates = built.map((b) => b.art);
  let freshPairs = splitByRoom(board.arts, candidates).fits.map((i) => built[i]);
  let fresh = freshPairs.map((b) => b.art);
  // Spatial room, checked against the saved free layout: placed arts are locked, so a new art
  // may only enter an existing gap (shrinking itself towards the minimum). Arts with no
  // fitting gap are skipped here — the upload dialog already marked them — and existing arts
  // are never moved to make room. With no placed rects there is nothing to fit around (first
  // pack on an empty board, or a backup restored onto one: its saved layout is the packing),
  // so the check is skipped — exactly as the upload dialog skips it.
  if (fresh.length) {
    const W = saneRatio(board.homeRatio);
    const boxes = new Map([...computeRects(board.home)].map(([id, r]) => [id, { x: r.x * W, y: r.y, w: r.w * W, h: r.h }]));
    if (boxes.size) {
      const { placed } = insertAll(boxes, fresh.map((a) => ({ id: a._id, aspect: a.width / a.height })), W);
      freshPairs = freshPairs.filter((b) => placed.has(b.art._id));
      fresh = freshPairs.map((b) => b.art);
    }
  }
  // Whole-batch memory guard, planned against the committed board: if the projected total is over
  // this device's limit nothing is added (no partial import), including when the existing board is
  // already over the limit — adding can only grow it. Existing arts are never removed here.
  if (fresh.length) {
    const projected = projectMemory(board.arts, fresh, deviceClass);
    if (projected.usedBytes > projected.limit) {
      throw new Error(
        `Not enough memory: adding these arts would use ${formatMemory(projected.usedBytes)} of the ${formatMemory(projected.limit)} limit (${formatMemory(projected.overBytes)} over). Remove some arts first — nothing was added.`,
      );
    }
  }
  return { fresh, skipped: newArts.length - fresh.length, snapSources: freshPairs.map((b) => b.snapSource) };
}

// Removing an art leaves its space free; reconcile drops it from the layout.
export function removeArtFromBoard(board, id) {
  if (!board.arts.some((art) => art._id === id)) return board;
  const arts = board.arts.filter((art) => art._id !== id);
  return { ...board, arts, home: reconcile(board.home, arts, board.homeRatio) };
}

export function clearBoard(board) {
  return board.arts.length ? { ...board, arts: [], home: null } : board;
}

// The user finished dragging or resizing: the tree they see becomes the saved one. Reconcile against
// the *current* arts, so a commit that started before another tab added an art cannot drop it.
export function applyLayoutChange(board, shown, ratio) {
  const home = reconcile(shown, board.arts, ratio);
  return { ...board, home, homeRatio: ratio };
}

export function tidyBoard(board, ratio) {
  return { ...board, home: tidyTree(board.arts, ratio), homeRatio: ratio };
}

// Whether two in-memory boards show the same document. Used to adopt another tab's board silently
// when only its revision changed (for example, a tab that has just opened and saved the same board).
export function sameBoard(a, b) {
  if (!a || !b || a.homeRatio !== b.homeRatio || a.arts.length !== b.arts.length) return false;
  const artSignature = (art) => `${art._id}\u0000${art.name}\u0000${art.tx},${art.ty},${art.px},${art.py},${art.width},${art.height}`;
  // Id-keyed, not order-keyed: the same arts in a different array order (another tab's reconcile
  // can produce one) are the same board, and must not manufacture a spurious adoption.
  const byId = new Map(b.arts.map((art) => [art._id, artSignature(art)]));
  if (a.arts.some((art) => byId.get(art._id) !== artSignature(art))) return false;
  // Compare what the board shows, rect by rect: the same boxes in a different chain order are the
  // same board, and serialising both trees walked every node on every remote write. Rects compare
  // with an epsilon: refit/unrefit round-trips leave ~1e-16 float residue, well under 1e-9, and
  // exact equality there read as a different board.
  const shown = computeRects(a.home), other = computeRects(b.home);
  if (shown.size !== other.size) return false;
  for (const [id, r] of shown) {
    const s = other.get(id);
    if (!s || Math.abs(r.x - s.x) > 1e-9 || Math.abs(r.y - s.y) > 1e-9 || Math.abs(r.w - s.w) > 1e-9 || Math.abs(r.h - s.h) > 1e-9) return false;
  }
  return true;
}

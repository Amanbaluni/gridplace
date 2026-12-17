// A coarse grid over the board, so "does this box hit anything?" only looks at the few arts in the
// cells it covers instead of at every art. Used by the packing/collage grow sweeps; at the 100-art
// cap drag, resize and findShrunkSpot scan their already-prepared box lists linearly (cheaper than
// maintaining an index per gesture).

import { clamp, overlaps } from "../../../utils/geometry.js";
import { DEFAULT_BOARD_RATIO, H } from "./trees.js";

const GRID_COLS = 24, GRID_ROWS = 14;

export class Space {
  constructor(entries = [], W = DEFAULT_BOARD_RATIO) {
    this.W = W;
    this.map = new Map();
    this.cells = new Map();
    this.cw = W / GRID_COLS;
    this.ch = H / GRID_ROWS;
    this.seen = new Map();   // id -> stamp of the last query that visited it (so a big art isn't visited once per cell)
    this.stamp = 0;
    for (const [id, box] of entries) this.set(id, box);
  }
  col(x) { return clamp(Math.floor(x / this.cw), 0, GRID_COLS - 1); }
  row(y) { return clamp(Math.floor(y / this.ch), 0, GRID_ROWS - 1); }
  set(id, box) {
    this.delete(id);
    this.map.set(id, box);
    const c1 = this.col(box.x + box.w), r1 = this.row(box.y + box.h);
    for (let r = this.row(box.y); r <= r1; r++) {
      for (let c = this.col(box.x); c <= c1; c++) {
        const k = r * GRID_COLS + c;
        let cell = this.cells.get(k);
        if (!cell) this.cells.set(k, (cell = new Set()));
        cell.add(id);
      }
    }
  }
  delete(id) {
    const box = this.map.get(id);
    if (!box) return;
    const c1 = this.col(box.x + box.w), r1 = this.row(box.y + box.h);
    for (let r = this.row(box.y); r <= r1; r++) for (let c = this.col(box.x); c <= c1; c++) this.cells.get(r * GRID_COLS + c)?.delete(id);
    this.map.delete(id);
  }
  // true if `s` hits any art (other than ignoreId, for the grow sweeps' try-a-bigger-box checks:
  // asking with the art excluded means a failed try needs no delete/set churn in the index)
  anyOverlap(s, ignoreId = null) {
    const c1 = this.col(s.x + s.w), r1 = this.row(s.y + s.h);
    for (let r = this.row(s.y); r <= r1; r++) {
      for (let c = this.col(s.x); c <= c1; c++) {
        const cell = this.cells.get(r * GRID_COLS + c);
        if (!cell) continue;
        for (const id of cell) if (id !== ignoreId && overlaps(s, this.map.get(id))) return true;
      }
    }
    return false;
  }
  // calls visit(id, box) once for every art `s` hits; visit returns true to stop early
  forEachOverlap(s, visit) {
    const stamp = ++this.stamp;
    const c1 = this.col(s.x + s.w), r1 = this.row(s.y + s.h);
    for (let r = this.row(s.y); r <= r1; r++) {
      for (let c = this.col(s.x); c <= c1; c++) {
        const cell = this.cells.get(r * GRID_COLS + c);
        if (!cell) continue;
        for (const id of cell) {
          if (this.seen.get(id) === stamp) continue;
          this.seen.set(id, stamp);
          const box = this.map.get(id);
          if (overlaps(s, box) && visit(id, box)) return;
        }
      }
    }
  }
  // how many distinct arts `s` hits
  countOverlap(s) {
    const stamp = ++this.stamp;
    let count = 0;
    const c1 = this.col(s.x + s.w), r1 = this.row(s.y + s.h);
    for (let r = this.row(s.y); r <= r1; r++) {
      for (let c = this.col(s.x); c <= c1; c++) {
        const cell = this.cells.get(r * GRID_COLS + c);
        if (!cell) continue;
        for (const id of cell) {
          if (this.seen.get(id) === stamp) continue;
          this.seen.set(id, stamp);
          if (overlaps(s, this.map.get(id))) count++;
        }
      }
    }
    return count;
  }
  overlapping(s) {
    const found = new Map();
    this.forEachOverlap(s, (id, box) => { found.set(id, box); return false; });
    return found;
  }
}

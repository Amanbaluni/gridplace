// Per-theme icon glyphs: pure data, no JSX/DOM (Node-testable from tests/themes.mjs).
// Geometry copied from the four original concept sprites (prototypes removed in the
// 2026-12 docs restructure; this file is now the canonical record):
//   atelier  (filled duotone, rounded, 24 grid; accent = its --green)
//   drafting (2px stroke, square caps, corner ticks, 24 grid)
//   pixel    (chunky filled rects, 20 grid)
//   swiss    (Bauhaus filled primitives, 24 grid)
// Node = {tag:"path",d,cls?,op?,dash?,sw?,evenodd?} | {tag:"rect",x,y,width,height,rx?,cls?,op?}
//      | {tag:"circle",cx,cy,r,cls?,op?}
// cls is a paint class resolved in themes.css (.g-accent/.g-changed/.g-ink/.g-paper/
// .g-warn/.g-danger/.g-ok/.g-outline/.g-line/.g-line-paper); no cls = inherit the
// <svg> fill/stroke (currentColor in the surface's ink/muted colour).
// Adaptations vs the sprites (geometry kept, paint/encoding changed):
// - White knockout details (#fffdf8 / #fff) become cls "g-paper" (= var(--surface)).
// - var(--green) parts become "g-accent"; pixel's pink diff square becomes "g-changed".
// - Atelier opacity=.55/.9 parts keep op; sprite `transform` attrs are baked into coords.
// - Pixel/swiss inline rects/paths are transcribed as-is; swiss <polygon> points become paths.
// - Swiss layers/diff stroked rects become cls "g-outline"; atelier stroke-only parts
//   (close, undo, clock hands) become cls "g-line"/"g-line-paper" with sw = sprite stroke-width.
// - Swiss sortName A-counter rect was currentColor-on-currentColor (invisible) in the sprite;
//   painted "g-paper" so the counter the geometry describes actually shows.
// - seed: no sprite glyph exists. Designed per set in-family: a five-pip die — atelier
//   rounded accent plate + paper round pips, drafting square outline + stroked round pips,
//   pixel chunky square plate + pixel pips, swiss square plate + square paper pips.
// - check: pixel's sprite i-check is used verbatim; drafting reuses the app's stroke check
//   (square caps from its render props); atelier/swiss are filled check ribbons in-family.
// - modeAuto/modeLight/modeDark: no sprite glyphs exist (the theme popover previously used
//   Unicode sun/moon glyphs). Designed per set in-family at each set's grid: a rayed sun disc
//   (light), a crescent (dark), and an outlined disc with a filled right half (auto).

const P = (d, cls, extra) => ({ tag: "path", d, ...(cls ? { cls } : {}), ...(extra ?? {}) });
const R = (x, y, width, height, rx, cls, extra) => ({
  tag: "rect", x, y, width, height,
  ...(rx ? { rx } : {}), ...(cls ? { cls } : {}), ...(extra ?? {}),
});
const C = (cx, cy, r, cls, extra) => ({ tag: "circle", cx, cy, r, ...(cls ? { cls } : {}), ...(extra ?? {}) });

export const GLYPH_NAMES = [
  "plus", "layers", "diff", "folder", "trash", "close", "upload", "download", "undo",
  "tidy", "fit", "sortName", "sortNewest", "sortSize", "grid", "sorted", "collage",
  "free", "arrow", "alert", "grip", "check", "seed", "modeAuto", "modeLight", "modeDark", "refresh",
];

export const GLYPH_SETS = {
  atelier: {
    render: { viewBox: "0 0 24 24", fill: "currentColor", stroke: "none", strokeWidth: 0, linecap: "round", linejoin: "round" },
    glyphs: {
      plus: [R(9, 3.5, 6, 17, 2.4), R(3.5, 9, 17, 6, 2.4)],
      layers: [
        P("M12 2.8 21 7.4 12 12 3 7.4Z", "g-accent"),
        P("M3.6 11.2 12 15.4l8.4-4.2 2 1.1-10.4 5.2L1.6 12.3Z"),
        P("M3.6 15.6 12 19.8l8.4-4.2 2 1.1-10.4 5.2L1.6 16.7Z", undefined, { op: 0.55 }),
      ],
      diff: [
        R(8.5, 4, 12, 12, 3, "g-accent"),
        R(3.5, 8, 12, 12, 3),
        R(7, 12.8, 5, 2.4, 1.2, "g-paper"),
        R(7.8, 12.3, 2.4, 5, 1.2, "g-paper"), // sprite rect had transform translate(-1.5 1.8), baked
      ],
      folder: [
        P("M3 6.5A2.5 2.5 0 0 1 5.5 4h3l2 2.4h8A2.5 2.5 0 0 1 21 8.9V18a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18Z"),
        P("M3 10.5h18V18a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18Z", "g-accent", { op: 0.9 }),
      ],
      trash: [
        R(3.5, 5.2, 17, 3, 1.5, "g-accent"),
        P("M6.2 9.5h11.6l-1 9.2A2.3 2.3 0 0 1 14.5 20.8H9.5a2.3 2.3 0 0 1-2.3-2.1Z"),
        R(8.8, 12, 2, 6, 1, "g-paper"),
        R(13.2, 12, 2, 6, 1, "g-paper"),
      ],
      close: [P("M6 6l12 12M18 6 6 18", "g-line", { sw: 3.4 })],
      upload: [
        P("M11.5 3.5h3a1 1 0 0 1 1 1V11h2.6L12.5 16.8 6.9 11H9.5V4.5a1 1 0 0 1 1-1Z", "g-accent"), // translate(.5 0) baked
        P("M4 15.5h4v2.6H4.8A1.8 1.8 0 0 0 6.6 20h10.8a1.8 1.8 0 0 0 1.8-1.9v-2.6H20v3.4a3.2 3.2 0 0 1-3.2 3.1H7.2A3.2 3.2 0 0 1 4 18.9Z"),
      ],
      download: [
        P("M11.5 3.7h3a1 1 0 0 1 1 1V11.5h2.6L12.5 17.3 6.9 11.5H9.5V4.7a1 1 0 0 1 1-1Z", "g-accent"), // translate(.5 -4.5) baked
        R(4, 19.4, 16, 2.8, 1.4),
      ],
      undo: [
        P("M10.5 5.5 4.5 11.5l6 6", "g-line", { sw: 3.2 }),
        P("M5.5 11.5H13a6 6 0 0 1 0 12h-2.4", "g-line", { sw: 3.2 }),
      ],
      refresh: [
        P("M20 12a8 8 0 1 1-2.3-5.7", "g-line", { sw: 3 }),
        P("M20.6 2.9v3.8h-3.8", "g-line", { sw: 3 }),
      ],
      tidy: [
        P("M5 3.5h4.5V12a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2V3.5h4.5V13a8 8 0 0 1-8 8h0a8 8 0 0 1-8-8V3.5Z"), // translate(-1 0) baked
        R(4.5, 3.5, 5, 4.5, 1, "g-accent"),
        R(14.5, 3.5, 5, 4.5, 1, "g-accent"),
      ],
      fit: [
        P("M4 4h5v3H7v2H4Z"), P("M15 4h5v5h-3V7h-2Z"),
        P("M4 15h3v2h2v3H4Z"), P("M17 15h3v5h-5v-3h2Z"),
        R(9.5, 9.5, 5, 5, 1.4, "g-accent"),
      ],
      sortName: [
        P("M8.2 3.8 12 19h-2.7L8.6 15H5L4.3 19H1.6L5.4 3.8Z"),
        P("M6.1 11.8h1.4l.7 2.4H5.4Z", "g-paper"),
        P("M15 5.5h6.4l-4.2 5.7h4.2v2h-6.8V11l4.2-5.6H15Z", "g-accent"),
        R(15, 16, 6.4, 2.2, 1.1, "g-accent"),
      ],
      sortNewest: [
        C(12, 12, 8.6),
        P("M12 7.2V12l3.6 2.2", "g-line-paper", { sw: 2.6 }),
        C(12, 12, 1.6, "g-accent"),
      ],
      sortSize: [
        R(3, 3, 12.5, 12.5, 2.5, "g-accent"),
        R(15.5, 15.5, 6, 6, 1.8),
        C(9.2, 9.2, 2.2, "g-paper"),
      ],
      grid: [
        R(3.5, 3.5, 7.4, 7.4, 2, "g-accent"),
        R(13.1, 3.5, 7.4, 7.4, 2),
        R(3.5, 13.1, 7.4, 7.4, 2),
        R(13.1, 13.1, 7.4, 7.4, 2, undefined, { op: 0.55 }),
      ],
      sorted: [
        R(3, 4.5, 18, 4.2, 2.1, "g-accent"),
        R(3, 10, 13, 4.2, 2.1),
        R(3, 15.5, 8, 4.2, 2.1, undefined, { op: 0.55 }),
      ],
      collage: [
        R(3, 3.5, 10, 8, 2),
        R(14.5, 3.5, 6.5, 12, 2, "g-accent"),
        R(3, 13, 6, 7.5, 2, undefined, { op: 0.55 }),
        R(10.5, 13, 10.5, 7.5, 2),
      ],
      free: [
        R(9.4, 9.4, 5.2, 5.2, 1.5, "g-accent"),
        P("M12 2.5 14.6 6H9.4Z"), P("M12 21.5 9.4 18h5.2Z"),
        P("M2.5 12 6 9.4v5.2Z"), P("M21.5 12 18 14.6V9.4Z"),
        R(10.8, 5.2, 2.4, 4.4), R(10.8, 14.4, 2.4, 4.4),
        R(5.2, 10.8, 4.4, 2.4), R(14.4, 10.8, 4.4, 2.4),
      ],
      arrow: [R(3, 10.2, 12.5, 3.6, 1.8), P("M14.5 4.5 21 12l-6.5 7.5Z", "g-accent")],
      alert: [
        P("M12 3.2 21.5 19a2 2 0 0 1-1.7 3H4.2a2 2 0 0 1-1.7-3Z", "g-warn"), // sprite --ochre-fill
        R(10.7, 10, 2.6, 5.4, 1.3, "g-paper"),
        C(12, 17.8, 1.5, "g-paper"),
      ],
      grip: [
        C(8, 7, 2.1), C(16, 7, 2.1, "g-accent"), C(8, 12, 2.1),
        C(16, 12, 2.1, undefined, { op: 0.55 }),
        C(8, 17, 2.1, undefined, { op: 0.55 }), C(16, 17, 2.1),
      ],
      check: [P("M3 13l6 6L21 7l-2-2-10 10-4-4Z")], // filled ribbon adapted from the app check path
      seed: [
        R(4, 4, 16, 16, 4, "g-accent"),
        C(8.5, 8.5, 1.9, "g-paper"), C(15.5, 8.5, 1.9, "g-paper"),
        C(12, 12, 1.9, "g-paper"),
        C(8.5, 15.5, 1.9, "g-paper"), C(15.5, 15.5, 1.9, "g-paper"),
      ],
      modeAuto: [C(12, 12, 8.5, "g-outline"), P("M12 3.5a8.5 8.5 0 0 1 0 17Z")],
      modeLight: [C(12, 12, 4.2), R(11, 2.5, 2, 3.4), R(11, 18.1, 2, 3.4), R(2.5, 11, 3.4, 2), R(18.1, 11, 3.4, 2)],
      modeDark: [P("M19.8 14.6A8.6 8.6 0 1 1 9.4 4.2a10.2 10.2 0 0 0 10.4 10.4Z")],
    },
  },

  drafting: {
    render: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, linecap: "square", linejoin: "miter" },
    glyphs: {
      plus: [P("M12 4v16M4 12h16"), P("M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3")],
      layers: [P("M8 3h13v13H8z"), P("M3 8v13h13"), P("M3 8h5M16 16v5H3v-5")],
      diff: [ // sprite i-compare
        P("M4 4h10v16H4z"),
        P("M14 4h6v16h-6", undefined, { dash: "3 2" }),
        P("M9 9l3 3-3 3"),
      ],
      folder: [P("M3 5h7l2 3h9v11H3z"), P("M3 10h18")],
      trash: [P("M4 5h16M9 5V3h6v2M6 5l1 16h10l1-16"), P("M10 9v8M14 9v8M4 5h16")],
      close: [P("M5 5l14 14M19 5L5 19"), P("M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4")],
      upload: [P("M12 3v12M6 8l6-5 6 5"), P("M4 16v5h16v-5"), P("M4 16l-1 5M20 16l1 5")],
      download: [P("M12 3v12M6 10l6 5 6-5"), P("M4 19h16M4 16v3M20 16v3")],
      undo: [P("M8 5L3 10l5 5"), P("M3 10h11a6 6 0 0 1 0 12h-4"), P("M16 3v3h3")],
      refresh: [P("M20 12a8 8 0 1 1-2.3-5.7"), P("M20.6 2.9v3.8h-3.8")],
      tidy: [P("M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"), P("M2 2h3M19 2h3v3M22 19v3h-3M5 22H2v-3")],
      fit: [P("M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"), P("M4 4l6 6M20 4l-6 6M20 20l-6-6M4 20l6-6")],
      sortName: [P("M4 20L8 4l4 16M5.5 14h5"), P("M15 5h6l-6 7h6M15 20h6")], // sprite i-sort-az
      sortNewest: [P("M13 3h8v8h-8z"), P("M17 3v4l3 2"), P("M3 13h8M3 17h8M3 21h5")], // sprite i-sort-new
      sortSize: [P("M4 20V10M10 20V4M16 20v-9M21 20H3")], // sprite i-sort-big (bars)
      grid: [P("M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z")],
      sorted: [P("M4 6h16M4 12h12M4 18h8"), P("M18 15l3 3-3 3")],
      collage: [P("M5 5h9v9H5z"), P("M11 11h9v9h-9z"), P("M14 3h7v7")],
      free: [P("M4 6h6v6H4zM14 3h7v7h-7zM13 13h6v6h-6zM4 16h5v4H4z")],
      arrow: [P("M3 12h17M14 5l7 7-7 7")],
      alert: [P("M12 3L22 20H2z"), P("M12 9v6M12 18v.5")],
      grip: [P("M9 5h1M14 5h1M9 12h1M14 12h1M9 19h1M14 19h1"), P("M3 3h18M3 21h18")],
      check: [P("M5 12.5l4.5 4.5L19 7.5")], // current app CheckIcon path, square caps from render
      seed: [
        P("M4 4h16v16H4z", "g-accent"),
        C(8, 8, 1.2), C(16, 8, 1.2), C(12, 12, 1.2), C(8, 16, 1.2), C(16, 16, 1.2),
      ],
      modeAuto: [C(12, 12, 8.5, "g-outline"), P("M12 3.5a8.5 8.5 0 0 1 0 17Z")],
      modeLight: [C(12, 12, 4.2), R(11, 2.5, 2, 3.4), R(11, 18.1, 2, 3.4), R(2.5, 11, 3.4, 2), R(18.1, 11, 3.4, 2)],
      modeDark: [P("M19.8 14.6A8.6 8.6 0 1 1 9.4 4.2a10.2 10.2 0 0 0 10.4 10.4Z")],
    },
  },

  pixel: {
    render: { viewBox: "0 0 20 20", fill: "currentColor", stroke: "none", strokeWidth: 0, linecap: "square", linejoin: "miter" },
    glyphs: {
      plus: [R(8, 2, 4, 16), R(2, 8, 16, 4)],
      layers: [
        P("M10 2 18 6 14 6 14 9 10 11 6 9 6 6 2 6Z"),
        R(4, 12, 12, 2), R(6, 16, 8, 2), R(10, 6, 4, 6),
      ],
      diff: [R(2, 4, 9, 12), R(9, 2, 9, 12, undefined, "g-changed"), R(9, 8, 4, 4, undefined, "g-paper")],
      folder: [P("M2 5h6l2 3h8v9H2Z"), R(2, 13, 16, 2)],
      trash: [
        R(3, 3, 14, 3), R(8, 1, 4, 2), P("M5 8h10l-1 11H6Z"),
        R(8, 10, 1.6, 6, undefined, "g-paper"), R(11, 10, 1.6, 6, undefined, "g-paper"),
      ],
      close: [P("M3 4h4L10 7l3-3h4v4l-3 3 3 3v4h-4l-3-3-3 3H3v-4l3-3-3-3Z")], // translate(0,-1) baked
      upload: [
        P("M10 4v9H6l4-5 4 5h-4Z"), // translate(0,2) baked
        R(8, 2, 4, 7), R(3, 14, 14, 3), R(3, 18, 14, 2),
      ],
      download: [R(8, 2, 4, 9), P("M5 10h4l1 3 1-3h4l-5 6Z"), R(3, 17, 14, 2)],
      undo: [P("M8 3 3 8h4v6H4v3h7V8h4Z"), R(11, 8, 7, 3)],
      refresh: [
        R(6, 2, 7, 2), R(13, 4, 2, 3), P("M12 2 18 5l-6 3z"),
        R(7, 16, 7, 2), R(5, 13, 2, 3), P("M8 18 2 15l6-3z"),
      ],
      tidy: [
        R(3, 3, 5, 5), R(3, 11, 5, 5), R(12, 7, 5, 5),
        R(15, 2, 2, 4), R(13, 3.6, 6, 2),
        R(3, 8.6, 14, 1.6, undefined, "g-ok"), // sprite teal #00b8a9
      ],
      fit: [
        P("M3 3h6v3H6v3H3Z"), P("M17 3h-6v3h3v3h3Z"),
        P("M3 17h6v-3H6v-3H3Z"), P("M17 17h-6v-3h3v-3h3Z"),
      ],
      sortName: [
        P("M6 3 10 17h-3L6 13H3L2 17H0L4 3Z"),
        P("M4.6 7 6 11H3.4Z", "g-paper"),
        R(12, 3, 6, 3),
        P("M18 6 12 14h6v3h-8l6-8h-4V6Z"),
      ],
      sortNewest: [ // sprite i-sort-new (calendar with hands)
        R(3, 4, 14, 14), R(7, 2, 2, 4), R(11, 2, 2, 4),
        R(5, 6, 10, 2, undefined, "g-paper"), R(9, 10, 2, 4, undefined, "g-paper"), R(11, 12, 4, 2, undefined, "g-paper"),
      ],
      sortSize: [R(2, 3, 4, 14), R(8, 7, 4, 10), R(14, 11, 4, 6)], // sprite i-sort-big (bars)
      grid: [R(2, 2, 7, 7), R(11, 2, 7, 7), R(2, 11, 7, 7), R(11, 11, 7, 7)],
      sorted: [R(2, 3, 16, 3), R(2, 8.5, 12, 3), R(2, 14, 8, 3)],
      collage: [
        R(2, 6, 10, 10), R(8, 2, 10, 10),
        R(11, 5, 4, 4, undefined, "g-danger"), // sprite #ff5a4e
        R(5, 9, 4, 4, undefined, "g-accent"), // sprite #ffc800 (pixel accent)
      ],
      free: [
        R(8, 2, 4, 16), R(2, 8, 16, 4),
        P("M10 0 13 5H7Z"), P("M10 20 7 15h6Z"), P("M0 10 5 7v6Z"), P("M20 10 15 13V7Z"),
      ],
      arrow: [R(2, 8, 11, 4), P("M12 4 19 10l-7 6Z")],
      alert: [
        P("M10 2 19 18H1Z"),
        R(9, 9, 2, 5, undefined, "g-paper"), R(9, 15.4, 2, 2, undefined, "g-paper"),
      ],
      grip: [
        R(3, 4, 4, 4), R(8, 4, 4, 4), R(13, 4, 4, 4),
        R(3, 8, 4, 4), R(8, 8, 4, 4), R(13, 8, 4, 4),
        R(3, 12, 4, 4), R(8, 12, 4, 4), R(13, 12, 4, 4),
      ],
      check: [P("M7 15 2 10l2-2 3 3 7-8 2 2Z")], // sprite i-check verbatim
      seed: [
        R(3, 3, 14, 14),
        R(6, 6, 2, 2, undefined, "g-paper"), R(12, 6, 2, 2, undefined, "g-paper"),
        R(9, 9, 2, 2, undefined, "g-paper"),
        R(6, 12, 2, 2, undefined, "g-paper"), R(12, 12, 2, 2, undefined, "g-paper"),
      ],
      modeAuto: [C(10, 10, 7, "g-outline"), P("M10 3a7 7 0 0 1 0 14Z")],
      modeLight: [C(10, 10, 3.5), R(9, 2, 2, 3), R(9, 15, 2, 3), R(2, 9, 3, 2), R(15, 9, 3, 2)],
      modeDark: [P("M16.5 12.2A7.2 7.2 0 1 1 7.8 3.5a8.5 8.5 0 0 0 8.7 8.7Z")],
    },
  },

  swiss: {
    render: { viewBox: "0 0 24 24", fill: "currentColor", stroke: "none", strokeWidth: 0, linecap: "square", linejoin: "miter" },
    glyphs: {
      plus: [R(10, 3, 4, 18), R(3, 10, 18, 4)],
      layers: [R(7, 3, 14, 14, undefined, "g-outline"), R(3, 7, 14, 14)],
      diff: [
        R(3, 6, 12, 12, undefined, "g-outline"),
        R(9, 3, 12, 12),
        R(6, 10, 3, 3, undefined, "g-paper"), R(12, 10, 3, 3, undefined, "g-paper"),
      ],
      folder: [P("M3 5h7l2 2h9v12H3z")],
      trash: [
        R(3, 5, 18, 3), R(9, 2, 6, 3), P("M5 9h14l-1.4 12H6.4z"),
        R(9, 12, 2, 6, undefined, "g-paper"), R(13, 12, 2, 6, undefined, "g-paper"),
      ],
      close: [P("M4 3h5l3 4 3-4h5v5l-4 4 4 4v5h-5l-3-4-3 4H4v-5l4-4-4-4Z")], // sprite polygon
      upload: [R(10, 3, 4, 14), P("M12 3 4 11h4v6h8v-6h4Z"), R(3, 20, 18, 3)],
      download: [R(10, 3, 4, 13), P("M12 21 4 13h4V7h8v6h4Z"), R(3, 20, 18, 3)],
      undo: [P("M10 4 2 12l8 8v-5h5v4h5v-9H10Z"), R(2, 10, 8, 4)],
      refresh: [
        P("M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3.2a6.8 6.8 0 1 1 0 13.6 6.8 6.8 0 0 1 0-13.6z", undefined, { evenodd: true }),
        P("M16.8 1.6 22.4 3.2 18.2 7.4z"),
        P("M7.2 22.4 1.6 20.8 5.8 16.6z"),
      ],
      tidy: [R(3, 3, 6, 6), R(15, 3, 6, 6), R(3, 15, 6, 6), R(15, 15, 6, 6), R(10, 10, 4, 4)],
      fit: [
        R(2, 2, 7, 3), R(2, 2, 3, 7), R(15, 2, 7, 3), R(19, 2, 3, 7),
        R(2, 19, 7, 3), R(2, 15, 3, 7), R(15, 19, 7, 3), R(19, 15, 3, 7),
        R(9, 9, 6, 6),
      ],
      sortName: [
        P("M6 3h3l3 12H9l-.6-3H5.6L4.8 15H2Z"),
        R(6.2, 9, 2.6, 2, undefined, "g-paper"), // sprite counter rect; was invisible currentColor, see header
        R(14, 4, 8, 3),
        P("M22 8 14 17h8v4h-9v-3.5l5.5-5H13V8Z"),
      ],
      sortNewest: [
        P("M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14z", undefined, { evenodd: true }),
        R(11, 6, 2, 7), R(11, 11, 6, 2),
      ],
      sortSize: [R(3, 3, 13, 13), R(15, 15, 6, 6)],
      grid: [R(3, 3, 8, 8), R(13, 3, 8, 8), R(3, 13, 8, 8), R(13, 13, 8, 8)],
      sorted: [R(9, 3, 12, 4), R(5, 10, 16, 4), R(12, 17, 9, 4)],
      collage: [R(2, 2, 11, 10), R(15, 2, 7, 13), R(2, 14, 6, 8), R(10, 14, 3, 8), R(15, 17, 7, 5)],
      free: [R(3, 4, 8, 6), R(13, 3, 8, 9), R(5, 12, 7, 9), R(14, 14, 6, 7)],
      arrow: [R(2, 10, 14, 4), P("M24 12 14 4v16Z")],
      alert: [
        P("M12 2 23 21H1Z"),
        R(11, 9, 2, 7, undefined, "g-paper"), R(11, 18, 2, 2, undefined, "g-paper"),
      ],
      grip: [
        R(3, 7, 4, 4), R(10, 7, 4, 4), R(17, 7, 4, 4),
        R(3, 13, 4, 4), R(10, 13, 4, 4), R(17, 13, 4, 4),
      ],
      check: [P("M4 13l5 5L20 7l-2-2-9 9-3-3Z")], // filled ribbon adapted from the app check path
      seed: [
        R(3, 3, 18, 18, undefined, "g-accent"),
        R(6, 6, 3, 3, undefined, "g-paper"), R(15, 6, 3, 3, undefined, "g-paper"),
        R(10.5, 10.5, 3, 3, undefined, "g-paper"),
        R(6, 15, 3, 3, undefined, "g-paper"), R(15, 15, 3, 3, undefined, "g-paper"),
      ],
      modeAuto: [C(12, 12, 8.5, "g-outline"), P("M12 3.5a8.5 8.5 0 0 1 0 17Z")],
      modeLight: [C(12, 12, 4.2), R(11, 2.5, 2, 3.4), R(11, 18.1, 2, 3.4), R(2.5, 11, 3.4, 2), R(18.1, 11, 3.4, 2)],
      modeDark: [P("M19.8 14.6A8.6 8.6 0 1 1 9.4 4.2a10.2 10.2 0 0 0 10.4 10.4Z")],
    },
  },

  // retro: CRT pixel set — 2px square blocks on the 16 grid, stepped
  // diagonals (no smooth slopes), square terminals; accent parts reuse
  // the existing paint classes only.
  retro: {
    render: { viewBox: "0 0 16 16", fill: "currentColor", stroke: "none", strokeWidth: 0, linecap: "square", linejoin: "miter" },
    glyphs: {
      plus: [
        R(6, 2, 4, 4), R(2, 6, 4, 4), R(10, 6, 4, 4), R(6, 10, 4, 4),
        R(6, 6, 4, 4, undefined, "g-accent"),
      ],
      layers: [
        P("M6 2h4v2h2h2v2h-2v2h-2v2h-4v-2h-2v-2h-2v-2h2v-2z", "g-accent"),
        R(2, 11, 12, 2),
        R(4, 14, 8, 2, undefined, undefined, { op: 0.55 }),
      ],
      diff: [
        R(1, 4, 8, 8),
        R(7, 2, 8, 2, undefined, "g-accent"), R(7, 8, 8, 2, undefined, "g-accent"),
        R(7, 4, 2, 4, undefined, "g-accent"), R(13, 4, 2, 4, undefined, "g-accent"),
        R(10, 5, 2, 2, undefined, "g-changed"),
      ],
      folder: [
        P("M2 2h6v2h2v2h4v8H2z"),
        R(2, 9, 12, 2, undefined, "g-accent"),
      ],
      trash: [
        R(6, 1, 4, 2),
        R(2, 3, 12, 2, undefined, "g-accent"),
        R(3, 6, 10, 2), R(4, 8, 8, 4), R(5, 12, 6, 2),
        R(6, 10, 2, 3, undefined, "g-paper"), R(9, 10, 2, 3, undefined, "g-paper"),
      ],
      close: [
        P("M1 2h4l3 3 3-3h4v3l-3 3 3 3v3h-4l-3-3-3 3H1v-3l3-3-3-3z"),
        R(7, 7, 2, 2, undefined, "g-accent"),
      ],
      upload: [
        P("M7 1h2v2h2v2h2v2h-2v4H5V7H3V5h2V3h2z"),
        R(3, 11, 2, 2, undefined, "g-accent"), R(11, 11, 2, 2, undefined, "g-accent"),
        R(3, 13, 10, 2, undefined, "g-accent"),
      ],
      download: [
        P("M5 2h6v2h2v2h2v2h-2v2h-2v2h-2v2H7v-2H5v-2H3v-2H1V6h2V4h2z"),
        R(1, 14, 5, 2, undefined, "g-accent"), R(10, 14, 5, 2, undefined, "g-accent"),
      ],
      undo: [
        R(4, 3, 4, 2), R(2, 5, 6, 2), R(4, 7, 4, 2),
        R(7, 4, 6, 3),
        R(11, 7, 3, 4),
        R(5, 10, 9, 3),
        R(5, 10, 3, 3, undefined, "g-accent"),
      ],
      refresh: [
        R(4, 1, 7, 2), R(11, 3, 2, 3),
        R(12, 1, 3, 2, undefined, "g-accent"), R(13, 3, 2, 2, undefined, "g-accent"),
        R(5, 13, 7, 2), R(3, 10, 2, 3),
        R(1, 13, 3, 2, undefined, "g-accent"), R(2, 11, 2, 2, undefined, "g-accent"),
      ],
      tidy: [
        R(2, 11, 4, 4), R(6, 7, 4, 4), R(10, 3, 4, 4, undefined, "g-accent"),
        R(2, 7, 2, 2, undefined, "g-ok"), R(6, 3, 2, 2, undefined, "g-ok"),
      ],
      fit: [
        R(1, 1, 5, 2), R(1, 1, 2, 5),
        R(10, 1, 5, 2), R(13, 1, 2, 5),
        R(1, 13, 5, 2), R(1, 10, 2, 5),
        R(10, 13, 5, 2), R(13, 10, 2, 5),
        R(6, 6, 4, 4, undefined, "g-accent"),
      ],
      sortName: [
        R(2, 2, 4, 2), R(1, 4, 2, 6), R(5, 4, 2, 6), R(1, 10, 7, 2),
        R(1, 12, 2, 2), R(5, 12, 2, 2),
        R(3, 6, 2, 4, undefined, "g-paper"),
        R(10, 2, 5, 2),
        R(13, 4, 2, 2), R(12, 6, 2, 2), R(11, 8, 2, 2), R(10, 10, 2, 2),
        R(10, 12, 5, 2, undefined, "g-accent"),
      ],
      sortNewest: [
        R(3, 4, 10, 11),
        R(3, 4, 10, 3, undefined, "g-accent"),
        R(5, 2, 2, 4), R(9, 2, 2, 4),
        R(7, 9, 2, 4, undefined, "g-paper"), R(7, 11, 4, 2, undefined, "g-paper"),
      ],
      sortSize: [
        R(1, 10, 4, 5), R(6, 6, 4, 9), R(11, 2, 4, 13, undefined, "g-accent"),
      ],
      grid: [
        R(1, 1, 6, 6),
        R(9, 1, 6, 2), R(9, 5, 6, 2), R(9, 3, 2, 2), R(13, 3, 2, 2),
        R(1, 9, 6, 6, undefined, "g-accent"),
        R(9, 9, 6, 6, undefined, undefined, { op: 0.55 }),
      ],
      sorted: [
        R(1, 3, 2, 2), R(1, 7, 2, 2), R(1, 11, 2, 2),
        R(5, 3, 10, 2, undefined, "g-accent"), R(5, 7, 7, 2),
        R(5, 11, 4, 2, undefined, undefined, { op: 0.55 }),
      ],
      collage: [
        R(1, 5, 9, 9),
        R(6, 1, 9, 2, undefined, "g-accent"), R(6, 8, 9, 2, undefined, "g-accent"),
        R(6, 3, 2, 5, undefined, "g-accent"), R(13, 3, 2, 5, undefined, "g-accent"),
        R(8, 7, 4, 4, undefined, "g-changed"),
        R(11, 11, 4, 4),
      ],
      free: [
        R(1, 2, 5, 5), R(10, 1, 4, 4, undefined, "g-accent"), R(8, 7, 3, 3),
        R(3, 10, 4, 4, undefined, undefined, { op: 0.55 }), R(11, 11, 4, 4),
        R(3, 4, 2, 2, undefined, "g-paper"),
      ],
      arrow: [
        R(1, 7, 11, 2),
        R(8, 3, 3, 2, undefined, "g-accent"), R(10, 5, 3, 2, undefined, "g-accent"),
        R(12, 7, 3, 2, undefined, "g-accent"),
        R(10, 9, 3, 2, undefined, "g-accent"), R(8, 11, 3, 2, undefined, "g-accent"),
      ],
      alert: [
        P("M7 1h2v2h2v2h2v2h2v6H1V7h2V5h2V3h2z", "g-warn"),
        R(7, 6, 2, 4, undefined, "g-paper"), R(7, 11, 2, 2, undefined, "g-paper"),
      ],
      grip: [
        R(4, 2, 3, 3), R(9, 2, 3, 3, undefined, "g-accent"),
        R(4, 7, 3, 3), R(9, 7, 3, 3),
        R(4, 12, 3, 3, undefined, undefined, { op: 0.55 }), R(9, 12, 3, 3),
      ],
      check: [
        R(1, 7, 3, 3), R(3, 9, 3, 3), R(5, 11, 3, 3),
        R(7, 9, 3, 3), R(9, 6, 3, 3), R(11, 3, 3, 3),
      ],
      seed: [
        P("M4 2h8v2h2v8h-2v2H4v-2H2V4h2z", "g-accent"),
        R(4, 4, 2, 2, undefined, "g-paper"), R(10, 4, 2, 2, undefined, "g-paper"),
        R(7, 7, 2, 2, undefined, "g-paper"),
        R(4, 10, 2, 2, undefined, "g-paper"), R(10, 10, 2, 2, undefined, "g-paper"),
      ],
      modeAuto: [C(8, 8, 5.7, "g-outline"), P("M8 2.3a5.7 5.7 0 0 1 0 11.4Z")],
      modeLight: [R(6, 6, 4, 4), R(7, 1, 2, 3), R(7, 12, 2, 3), R(1, 7, 3, 2), R(12, 7, 3, 2)],
      modeDark: [P("M13.2 9.7A5.7 5.7 0 1 1 6.3 2.8a6.8 6.8 0 0 0 6.9 6.9Z")],
    },
  },
};

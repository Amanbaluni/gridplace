// The wplace colour palettes as [r, g, b] triples — the single source for snap
// targets and live-tile colour identification in the stats path.
//
// Pinned 2026-12-18 from wplace's client bundle (config `colors` array in
// zPvdDgP6.js, byte-identical in processing.worker; index order corroborated
// by the locale name map) and cross-checked against the union of PLTE colours
// in 26 live tiles (exactly these 63 opaque colours, no extras). Bundle
// index 0 is Transparent (rgb [0,0,0], special-cased, never a snap candidate);
// master indices here are bundle indices minus 1 (0 = Black … 62 = Light
// Stone). There is NO legacy palette table: `useLegacyColors` in .wplace files
// only changes which decoded pixels feed the quantiser, not the target palette.
//
// PALETTE_VERSION identifies these lists; snapped records store it so a
// palette revision correctly marks targets stale.

export const PALETTE_VERSION = "bundle64-2026-12-18";
export const TRANSPARENT_INDEX = 255;

// Bundle indices 1..63, in order (names in comments; master index = bundle - 1).
export const PALETTE_CURRENT = [
  [0, 0, 0], // 1 Black
  [60, 60, 60], // 2 Dark Gray
  [120, 120, 120], // 3 Gray
  [210, 210, 210], // 4 Light Gray
  [255, 255, 255], // 5 White
  [96, 0, 24], // 6 Deep Red
  [237, 28, 36], // 7 Red
  [255, 127, 39], // 8 Orange
  [246, 170, 9], // 9 Gold
  [249, 221, 59], // 10 Yellow
  [255, 250, 188], // 11 Light Yellow
  [14, 185, 104], // 12 Dark Green
  [19, 230, 123], // 13 Green
  [135, 255, 94], // 14 Light Green
  [12, 129, 110], // 15 Dark Teal
  [16, 174, 166], // 16 Teal
  [19, 225, 190], // 17 Light Teal
  [40, 80, 158], // 18 Dark Blue
  [64, 147, 228], // 19 Blue
  [96, 247, 242], // 20 Cyan
  [107, 80, 246], // 21 Indigo
  [153, 177, 251], // 22 Light Indigo
  [120, 12, 153], // 23 Dark Purple
  [170, 56, 185], // 24 Purple
  [224, 159, 249], // 25 Light Purple
  [203, 0, 122], // 26 Dark Pink
  [236, 31, 128], // 27 Pink
  [243, 141, 169], // 28 Light Pink
  [104, 70, 52], // 29 Dark Brown
  [149, 104, 42], // 30 Brown
  [248, 178, 119], // 31 Beige
  [170, 170, 170], // 32 Medium Gray
  [165, 14, 30], // 33 Dark Red
  [250, 128, 114], // 34 Light Red
  [228, 92, 26], // 35 Dark Orange
  [214, 181, 148], // 36 Light Tan
  [156, 132, 49], // 37 Dark Goldenrod
  [197, 173, 49], // 38 Goldenrod
  [232, 212, 95], // 39 Light Goldenrod
  [74, 107, 58], // 40 Dark Olive
  [90, 148, 74], // 41 Olive
  [132, 197, 115], // 42 Light Olive
  [15, 121, 159], // 43 Dark Cyan
  [187, 250, 242], // 44 Light Cyan
  [125, 199, 255], // 45 Light Blue
  [77, 49, 184], // 46 Dark Indigo
  [74, 66, 132], // 47 Dark Slate Blue
  [122, 113, 196], // 48 Slate Blue
  [181, 174, 241], // 49 Light Slate Blue
  [219, 164, 99], // 50 Light Brown
  [209, 128, 81], // 51 Dark Beige
  [255, 197, 165], // 52 Light Beige
  [155, 82, 73], // 53 Dark Peach
  [209, 128, 120], // 54 Peach
  [250, 182, 164], // 55 Light Peach
  [123, 99, 82], // 56 Dark Tan
  [156, 132, 107], // 57 Tan
  [51, 57, 65], // 58 Dark Slate
  [109, 117, 141], // 59 Slate
  [179, 185, 209], // 60 Light Slate
  [109, 100, 63], // 61 Dark Stone
  [148, 140, 107], // 62 Stone
  [205, 197, 158], // 63 Light Stone
];
// wplace's own names for bundle indices 1..63 (master index = bundle - 1),
// from the bundle's locale name map. Display only.
export const PALETTE_NAMES = [
  "Black", "Dark Gray", "Gray", "Light Gray", "White", "Deep Red", "Red",
  "Orange", "Gold", "Yellow", "Light Yellow", "Dark Green", "Green",
  "Light Green", "Dark Teal", "Teal", "Light Teal", "Dark Blue", "Blue",
  "Cyan", "Indigo", "Light Indigo", "Dark Purple", "Purple", "Light Purple",
  "Dark Pink", "Pink", "Light Pink", "Dark Brown", "Brown", "Beige",
  "Medium Gray", "Dark Red", "Light Red", "Dark Orange", "Light Tan",
  "Dark Goldenrod", "Goldenrod", "Light Goldenrod", "Dark Olive", "Olive",
  "Light Olive", "Dark Cyan", "Light Cyan", "Light Blue", "Dark Indigo",
  "Dark Slate Blue", "Slate Blue", "Light Slate Blue", "Light Brown",
  "Dark Beige", "Light Beige", "Dark Peach", "Peach", "Light Peach",
  "Dark Tan", "Tan", "Dark Slate", "Slate", "Light Slate", "Dark Stone",
  "Stone", "Light Stone",
];
export const paletteName = (i) => PALETTE_NAMES[i] ?? null;

// Master ordered list every snapped index refers into (= current palette;
// there are no legacy-only colours in the client bundle).
export const PALETTE_ALL = PALETTE_CURRENT;

export const rgbKey = (r, g, b) => (r << 16) | (g << 8) | b;
export const rgbHex = (r, g, b) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export const paletteHex = (i) => {
  const c = PALETTE_ALL[i];
  return c ? rgbHex(c[0], c[1], c[2]) : null;
};

// Exact RGB -> master index, for identifying live tile pixels. Colours in
// neither palette miss (UNKNOWN = -1 in the stats aggregator).
export function buildRgbLookup() {
  const map = new Map();
  PALETTE_ALL.forEach((c, i) => map.set(rgbKey(c[0], c[1], c[2]), i));
  return map;
}

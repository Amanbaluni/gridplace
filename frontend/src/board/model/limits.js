// Every limit the board and its files obey lives here. Changing a number in this file is the only
// edit needed; the validators, the file reader, the upload copy and the tests all import it.

// The wplace canvas is TILE_COUNT x TILE_COUNT tiles of TILE_SIZE x TILE_SIZE pixels.
export const TILE_COUNT = 2048;
export const TILE_SIZE = 1000;

// Longest side an art may have. 2048^2 = 4.19M px: one full-size display canvas is ~16.8 MB and the
// change tracker needs two more while Compare is on, which stays under the ~16.7M px canvas-area
// limit many iOS devices enforce. Raising this requires re-checking display and tracker memory.
export const MAX_ART_SIDE = 2048;

// The most arts one board takes.
export const MAX_BOARD_ARTS = 100;

// The smallest height an art may be shrunk to, as a fraction of the board height. This is the
// floor for drag-to-fit shrinking, resizing and placing a newly added art: locked neighbours
// never move, so an art only ever gets smaller than this by being imported already tiny (such
// an art keeps its current height as its floor rather than being grown).
export const MIN_ART_HEIGHT = 0.05;

// The most pixels all arts of one board may add up to. Every art keeps a full-size canvas (4 bytes
// per pixel, more while its changes are tracked), so without a cap a few huge arts could use more
// memory than a phone has and the browser would kill the page.
export const MAX_BOARD_PIXELS = 40_000_000;

// Longest name or id kept; anything longer in a saved board or a backup is cut.
export const MAX_NAME_LENGTH = 100;
export const MAX_ID_LENGTH = 64;

// A backup file is read into memory in one go, so it may not be larger than this.
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

// A board holds at most MAX_BOARD_ARTS arts, so a backup with more is damaged or hostile; listing
// thousands of rows would freeze the page.
export const MAX_FILE_ARTS = MAX_BOARD_ARTS;

// Saved layouts are chains of at most one node per art, so 100 arts are 100 levels deep. The cap
// only exists to stop a hostile file from nesting forever.
export const MAX_LAYOUT_DEPTH = 256;

// A stored ratio outside this band cannot be a real window shape (viewports run roughly 0.2..4):
// accepting it would pack arts to nothing or poison every rect fraction. Out-of-band ratios are
// treated as absent (the board then falls back to the viewport ratio).
export const MIN_BOARD_RATIO = 0.05;
export const MAX_BOARD_RATIO = 20;

// Whole-app memory budget (see board/model/memory.js). Browsers report RAM coarsely — Chromium caps
// `deviceMemory` at 8 GB and iOS Safari reports nothing — so each tier is sized for the smallest RAM
// in its class: an upper tier raised for 16 GB would also apply on 8 GB devices and risk the crash
// the limit exists to prevent.
const MB = 1024 * 1024;
export const MEMORY_LIMIT_PHONE_BASE = 256 * MB;   // phone, 4 GB
export const MEMORY_LIMIT_PHONE_UPPER = 384 * MB;  // phone, 8 GB and above
export const MEMORY_LIMIT_PC_BASE = 320 * MB;      // PC, 4 GB
export const MEMORY_LIMIT_PC_UPPER = 512 * MB;     // PC, 8 GB and above

// Fixed reserves counted once for every board: the shell/board state, and the tile cache. The tile
// cache reserve must match tileService's budget — both resolve it through
// memory.js#tileCacheReserveBytes for the same device class, so they cannot drift. PC tiers carry
// the larger reserve (R-05): 24 tiles resident instead of 12, affordable only where the tier
// limits are larger; phones keep 48 MB so their Compare headroom survives.
export const SHELL_RESERVE_BYTES = 24 * MB;
export const TILE_CACHE_RESERVE_BYTES = 48 * MB;
export const TILE_CACHE_RESERVE_BYTES_PC = 96 * MB;

// Per-pixel costs. Display (4) is always resident for every art; Compare's previous picture and
// overlay (8) are charged only for arts Compare actually tracks (see memory.js boardMemory and
// changeTracker pickTracked). Workspace: the three canvases of the one comparison in flight,
// counted once for the largest tracked art. ART_STEADY_BYTES_PER_PIXEL (12) remains as the
// "everything tracked" figure some callers still quote for a single art.
export const DISPLAY_BYTES_PER_PIXEL = 4;
export const COMPARE_BYTES_PER_PIXEL = 8;
export const ART_STEADY_BYTES_PER_PIXEL = DISPLAY_BYTES_PER_PIXEL + COMPARE_BYTES_PER_PIXEL;
export const ART_WORKSPACE_BYTES_PER_PIXEL = 12;

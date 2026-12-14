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

import { isValidArt, sanitizeArt } from "../utils/artValidation.js";

// The exported JSON file: everything needed to rebuild a board in another session.
const FILE_TYPE = "gridplace-board";
const FILE_VERSION = 1;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
// A board holds at most MAX_BOARD_ARTS arts, so a backup with far more is damaged or hostile; listing
// thousands of rows would freeze the page.
const MAX_FILE_ARTS = 500;

export function createBoardFile({ arts, layout, ratio }) {
  return JSON.stringify(
    { type: FILE_TYPE, version: FILE_VERSION, exportedAt: new Date().toISOString(), arts, layout, ratio },
    null,
    2,
  );
}

// Checks the text of an exported file and returns { arts, layout, ratio }. Throws an Error with a
// message the user can read if the file can't be used, so nothing is changed by a bad file.
export function parseBoardFile(text) {
  if (typeof text !== "string" || text.length > MAX_FILE_BYTES) throw new Error("This file is too large.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (!data || data.type !== FILE_TYPE || !Array.isArray(data.arts)) {
    throw new Error("This doesn't look like a gridplace export.");
  }
  if (data.arts.length > MAX_FILE_ARTS) throw new Error("This file has too many arts.");

  const ids = new Set();
  const arts = data.arts.map((art) => {
    if (!isValidArt(art)) throw new Error("This file contains a damaged art.");
    if (ids.has(art._id)) throw new Error("This file contains the same art twice.");
    ids.add(art._id);
    return sanitizeArt(art);
  });

  const ratio = Number.isFinite(data.ratio) && data.ratio > 0 ? data.ratio : null;
  return { arts, layout: data.layout ?? null, ratio };
}

// Reads a File the user picked and returns what parseBoardFile does. The size is checked before the
// file is read, so a huge file never gets loaded into memory.
export async function readBoardFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file is too large.");
  return parseBoardFile(await file.text());
}

// Hands `text` to the browser as a downloaded JSON file called `fileName`.
export function downloadJson(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

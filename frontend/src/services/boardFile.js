import { isValidArt } from "../utils/artValidation.js";

// The exported JSON file: everything needed to rebuild a board in another session.
const FILE_TYPE = "gridplace-board";
const FILE_VERSION = 1;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

export function createBoardFile({ arts, layout, ratio }) {
  return JSON.stringify(
    { type: FILE_TYPE, version: FILE_VERSION, exportedAt: new Date().toISOString(), arts, layout, ratio },
    null,
    2,
  );
}

// Checks an exported file and returns { arts, layout, ratio }. Throws an Error with a message
// the user can read if the file can't be used, so nothing is changed by a bad file.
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

  const ids = new Set();
  const arts = data.arts.map((art) => {
    if (!isValidArt(art)) throw new Error("This file contains a damaged art.");
    if (ids.has(art._id)) throw new Error("This file contains the same art twice.");
    ids.add(art._id);
    const { _id, name, tx, ty, px, py, width, height } = art;
    return { _id, name, tx, ty, px, py, width, height };
  });

  const ratio = Number.isFinite(data.ratio) && data.ratio > 0 ? data.ratio : null;
  return { arts, layout: data.layout ?? null, ratio };
}
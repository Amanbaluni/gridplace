import { MAX_FILE_BYTES } from "../board/model/limits.js";
import { BOARD_TYPE, BOARD_VERSION, parseBoardDocument } from "../board/model/schema.js";

// The exported JSON file: everything needed to rebuild a board in another session. The shape is
// unchanged from earlier releases, so a file written here imports there and the other way round.
const FILE_TYPE = BOARD_TYPE;
const FILE_VERSION = BOARD_VERSION;

export function createBoardFile({ arts, layout, ratio }) {
  return JSON.stringify(
    { type: FILE_TYPE, version: FILE_VERSION, exportedAt: new Date().toISOString(), arts, layout, ratio },
    null,
    2,
  );
}

const FILE_MESSAGES = {
  "not-json": "This file is not valid JSON.",
  "too-deep": "This file is nested too deeply.",
  "bad-shape": "This doesn't look like a gridplace export.",
  "bad-type": "This doesn't look like a gridplace export.",
  "bad-version": "This backup was made by a version of gridplace this page doesn't understand.",
  "arts-not-array": "This doesn't look like a gridplace export.",
};

// Checks the text of an exported file and returns { arts, layout, ratio }. Throws an Error with a
// message the user can read if the file can't be used, so nothing is changed by a bad file.
export function parseBoardFile(text) {
  if (typeof text !== "string") throw new Error("This file is too large.");
  // MAX_FILE_BYTES is a byte cap, so the string is measured as UTF-8: a string of multi-byte
  // characters can look short in code units and still be three times that in bytes.
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) throw new Error("This file is too large.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (!data || data.type !== FILE_TYPE || !Array.isArray(data.arts)) {
    throw new Error("This doesn't look like a gridplace export.");
  }

  // The schema owns version checking, layout range checks and the board caps.
  const result = parseBoardDocument(data, { mode: "file" });
  if (!result.document) {
    const first = result.errors[0];
    throw new Error((first && FILE_MESSAGES[first.code]) || first?.message || "This file can't be used.");
  }
  return {
    arts: result.document.arts,
    layout: result.document.layout,
    ratio: result.document.ratio,
    // Non-fatal losses (a partly unreadable arrangement): the import still proceeds, but the
    // caller should say so rather than let the arrangement silently not carry over.
    warning: result.warnings?.[0]?.message ?? null,
  };
}

// Reads a File the user picked and returns what parseBoardFile does. The size is checked before the
// file is read, so a huge file never gets loaded into memory.
export async function readBoardFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file is too large.");
  return parseBoardFile(await file.text());
}

// Hands `text` to the browser as a downloaded JSON file called `fileName`. The anchor has to be in
// the document for the click to count in every browser (Safari ignores a detached one), and it is
// removed again so a page full of exports leaves no nodes behind.
export function downloadJson(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

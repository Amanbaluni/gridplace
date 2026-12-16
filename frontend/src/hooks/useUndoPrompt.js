import { useCallback, useEffect, useRef, useState } from "react";
import { useBackLayer } from "./useBackLayer.js";

const UNDO_NOTE_MS = 6000;   // how long "deleted · undo" stays in the list

// The undo question and the deleted-art note (extracted from BoardPage): owns the asked undo
// step, the note timer, and the notice derivation for the status rail. Two kinds of change are
// asked about first: bringing back a deleted art, and a drag/resize/tidy while another
// arrangement is showing (it could not be seen there). A board replaced by another tab is
// asked about the same way, with its own kind.
export function useUndoPrompt({ undo, undoStep, mode, adoption, dismissAdoption, firstToolUse, showToast, hideToast, chooseMode, arts }) {
  const [asked, setAsked] = useState(null);              // the change Undo is asking about
  const [undoNote, setUndoNote] = useState(null);        // the name of the art just deleted, while it can still be brought back
  const undoTimer = useRef(0);
  useEffect(() => () => clearTimeout(undoTimer.current), []);

  const noteDeleted = useCallback((name) => {
    setUndoNote(name);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndoNote(null), UNDO_NOTE_MS);
  }, []);

  const applyUndo = useCallback(() => {
    firstToolUse();
    setAsked(null);
    setUndoNote(null);
    clearTimeout(undoTimer.current);
    undo();
    showToast(`Undid: ${undoStep.label}`);
  }, [firstToolUse, undo, undoStep, showToast]);

  // Undo from the tray or Ctrl+Z.
  function undoLast() {
    if (!undoStep) return;
    if (undoStep.restores || (undoStep.freeOnly && mode !== "free")) {
      hideToast();   // it would sit under the question on a narrow screen
      setAsked(undoStep);
    }
    else applyUndo();
  }
  const undoHidden = !!undoStep?.freeOnly && mode !== "free";   // the next undo changes something this arrangement doesn't show
  // the question goes away by itself if the change it is about is no longer the next one to undo
  const prompt = asked && asked === undoStep && !(asked.freeOnly && mode === "free") ? asked : null;
  const closePrompt = () => { setAsked(null); if (adoption) dismissAdoption(); };
  useBackLayer(!!prompt || !!adoption, closePrompt);
  let notice = null;
  if (adoption) {
    notice = { kind: "replaced", title: `Board replaced by ${adoption.label}`, detail: "Undo brings back this tab's version.", bold: "" };
  } else if (prompt?.restores) notice = { kind: "restore", title: "Restore art?", detail: "Deleted", bold: `“${prompt.name}”` };
  else if (prompt) {
    const name = arts.find((a) => a._id === prompt.id)?.name;
    notice = name
      ? { kind: "layout", title: "Go to free layout?", detail: prompt.type === "resize" ? "Resized" : "Moved", bold: `“${name}”` }
      : { kind: "layout", title: "Go to free layout?", detail: "Tidied the layout", bold: "" };
  }

  // The arrow only switches the view to free; pressing Undo there is what undoes. On the other
  // questions the same arrow restores the art (or this tab's board).
  function confirmPrompt() {
    if (adoption) { applyUndo(); return; }
    if (!prompt) return;
    if (!prompt.restores) { closePrompt(); chooseMode("free"); }
    else applyUndo();
  }

  // Clearing the question without the adoption dismissal closePrompt also does (mode changes).
  const clearAsked = () => setAsked(null);

  return { notice, undoNote, undoHidden, asked, applyUndo, undoLast, closePrompt, confirmPrompt, noteDeleted, clearAsked };
}

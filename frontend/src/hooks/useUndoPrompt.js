import { useCallback, useRef, useState } from "react";
import { Move, Trash2, Undo2 } from "lucide-react";
import { useBackLayer } from "./useBackLayer.js";

// The undo question and the deleted-art note (extracted from BoardPage): owns the asked undo
// step and derives the sticky prompt toast. Two kinds of change are asked about first:
// bringing back a deleted art, and a drag/resize/tidy while another arrangement is showing
// (it could not be seen there). A board replaced by another tab is asked about the same way,
// with its own kind. Deletions themselves are plain toasts with an Undo action (prototype);
// only the questions above need the persistent prompt form.
export function useUndoPrompt({ undo, undoStep, mode, adoption, dismissAdoption, firstToolUse, showToast, hideToast, chooseMode, arts }) {
  const [asked, setAsked] = useState(null);              // the change Undo is asking about
  const applyUndoRef = useRef(null);

  const noteDeleted = useCallback((name) => {
    showToast(`${name} deleted`, {
      icon: Trash2,
      actionLabel: "Undo",
      onAction: () => applyUndoRef.current?.(),
    });
  }, [showToast]);

  const applyUndo = useCallback(() => {
    firstToolUse();
    setAsked(null);
    undo();
    showToast(`Undid: ${undoStep.label}`);
    // The prompt toast's action button unmounts with its message: put the
    // keyboard back on the board (the old prompt's focus-return behaviour).
    requestAnimationFrame(() => document.querySelector(".board")?.focus({ preventScroll: true }));
  }, [firstToolUse, undo, undoStep, showToast]);
  applyUndoRef.current = applyUndo;

  // Undo from the tray or Ctrl+Z.
  function undoLast() {
    if (!undoStep) return;
    if (undoStep.restores || (undoStep.freeOnly && mode !== "free")) {
      hideToast();   // it would sit under the prompt on a narrow screen
      setAsked(undoStep);
    }
    else applyUndo();
  }
  const undoHidden = !!undoStep?.freeOnly && mode !== "free";   // the next undo changes something this arrangement doesn't show
  // the question goes away by itself if the change it is about is no longer the next one to undo
  const prompt = asked && asked === undoStep && !(asked.freeOnly && mode === "free") ? asked : null;
  const closePrompt = () => { setAsked(null); if (adoption) dismissAdoption(); };
  useBackLayer(!!prompt || !!adoption, closePrompt);

  // The prompt as a sticky toast (BoardPage syncs it into useToast's sticky slot).
  let promptToast = null;
  if (adoption) {
    promptToast = {
      text: `Board replaced by ${adoption.label}. Undo brings back this tab's version.`,
      icon: Undo2, actionLabel: "Undo", onAction: confirmPrompt, onDismiss: closePrompt,
    };
  } else if (prompt?.restores) {
    promptToast = {
      text: `Restore deleted art “${prompt.name}”?`,
      icon: Undo2, actionLabel: "Undo", onAction: confirmPrompt, onDismiss: closePrompt,
    };
  } else if (prompt) {
    const name = arts.find((a) => a._id === prompt.id)?.name;
    promptToast = {
      text: name
        ? `${prompt.type === "resize" ? "Resized" : "Moved"} “${name}” — switch to free layout to undo it there.`
        : "Tidied the layout — switch to free layout to undo it there.",
      icon: Move, actionLabel: "Go to free layout", onAction: confirmPrompt, onDismiss: closePrompt,
    };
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

  return { promptToast, undoHidden, asked, applyUndo, undoLast, closePrompt, confirmPrompt, noteDeleted, clearAsked };
}

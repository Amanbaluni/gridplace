import { useEffect, useRef } from "react";
import { ArrowRight, Undo2 } from "lucide-react";
import StatusPlate from "./StatusPlate.jsx";
import { Button } from "./ui/button.jsx";

// The question before an undo. `notice` is { kind: "layout" | "restore" | "replaced", title, detail,
// bold }, or null. It lives in the status rail, which only mounts it while there is a question, so
// there is no stale copy to animate out.
//
// A question from this tab's own action takes keyboard focus while it is open (one Enter to
// answer), and hands focus back to whatever had it before. A remote adoption ("replaced") never
// takes focus — it is announced by the rail's live region only — and neither does any question
// that arrives while the user is typing or a dialog is open: stealing focus mid-keystroke loses
// input, and the question remains one Tab away either way.
export default function UndoPrompt({ notice, onConfirm, onClose }) {
  const goRef = useRef(null);
  useEffect(() => {
    const active = document.activeElement;
    const typing = active && ((active instanceof HTMLInputElement && active.type !== "checkbox" && active.type !== "radio")
      || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || active.isContentEditable);
    const dialogOpen = !!document.querySelector(".modal-backdrop");
    if (notice?.kind === "replaced" || typing || dialogOpen) return undefined;
    const opener = active;
    goRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
    // Mount-only: the kind is fixed for this prompt's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!notice) return null;
  const isLayout = notice.kind === "layout";
  const isReplaced = notice.kind === "replaced";
  const action = isReplaced ? "Undo board replacement" : isLayout ? "Go to free layout" : "Restore art";

  return (
    <StatusPlate
      className="undo-prompt open"
      role="group"
      label={notice.title}
      icon={<Undo2 className="size-4" />}
      title={notice.title}
      actions={(
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            ref={goRef}
            type="button"
            variant="default"
            size="icon-sm"
            onClick={onConfirm}
            aria-label={action}
            title={action}
          >
            <ArrowRight className="size-4" />
          </Button>
        </>
      )}
    >
      {notice.detail}
      {notice.bold ? <> <b>{notice.bold}</b></> : null}
    </StatusPlate>
  );
}

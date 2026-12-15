import { useEffect, useRef } from "react";
import StatusPlate from "./StatusPlate.jsx";
import { ArrowIcon, UndoIcon } from "./Icons.jsx";

// The question before an undo. `notice` is { kind: "layout" | "restore" | "replaced", title, detail,
// bold }, or null. It lives in the status rail, which only mounts it while there is a question, so
// there is no stale copy to animate out.
//
// A question takes keyboard focus while it is open, and hands focus back to whatever had it before.
export default function UndoPrompt({ notice, onConfirm, onClose }) {
  const goRef = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    goRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  if (!notice) return null;
  const isLayout = notice.kind === "layout";
  const isReplaced = notice.kind === "replaced";
  const action = isReplaced ? "Undo board replacement" : isLayout ? "Go to free layout" : "Restore art";

  return (
    <StatusPlate
      className="undo-prompt open"
      role="group"
      live="polite"
      label={notice.title}
      icon={<UndoIcon />}
      title={notice.title}
      actions={(
        <>
          <button className="btn quiet" onClick={onClose}>Cancel</button>
          <button
            ref={goRef}
            className="btn primary compact"
            onClick={onConfirm}
            aria-label={action}
            title={action}
          >
            <ArrowIcon />
          </button>
        </>
      )}
    >
      {notice.detail}
      {notice.bold ? <> <b>{notice.bold}</b></> : null}
    </StatusPlate>
  );
}

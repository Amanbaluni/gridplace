import { Check, X } from "lucide-react";
import { cn } from "../lib/utils.js";

// The prototype toast: one inverse pill, bottom-centre — icon, message, one
// optional action, optional dismiss for sticky conditions the user may wave
// away (expiry, undo questions). Hover pauses the fuse (BoardPage wires the
// hook's pause/resume). Announces via two always-mounted visually-hidden live
// regions (assertive for danger stickies, polite otherwise), because a live
// region must exist before its content changes to announce reliably.
export default function Toast({ toast, onAction, onPause, onResume }) {
  const Icon = toast?.icon ?? Check;
  const danger = !!toast && toast.tone === "danger";
  return (
    <>
      <div className="sr-only" role="alert">{danger ? toast.text : ""}</div>
      <div className="sr-only" role="status">{toast && !danger ? toast.text : ""}</div>
      {toast && (
        <div
          key={toast.n}
          className={cn("toast", toast.tone === "danger" && "toast-danger")}
          role="presentation"
          onMouseEnter={onPause}
          onMouseLeave={onResume}
          onFocus={onPause}
          onBlur={onResume}
        >
          <span className="toast-ic" aria-hidden="true"><Icon className="ic" /></span>
          <span className="toast-msg">{toast.text}</span>
          {toast.actionLabel && (
            <button type="button" className="toast-action" onClick={() => onAction?.(toast)}>
              {toast.actionLabel}
            </button>
          )}
          {toast.onDismiss && (
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={toast.onDismiss}>
              <X className="ic" />
            </button>
          )}
        </div>
      )}
    </>
  );
}

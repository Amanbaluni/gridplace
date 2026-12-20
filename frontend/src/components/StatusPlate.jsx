// The shape every message takes, wherever it comes from: a failed save, a deadline, a question, a
// passing note, the name of an art the keyboard moved to. One plate, one icon colour per level, one
// action group. The rail decides which message is showing; this decides what a message looks like.
import { cn } from "../lib/utils.js";

const TONE_ICON = {
  accent: "bg-accent-soft text-accent-on-soft-hi",
  danger: "bg-danger-soft text-danger-on-soft",
  warn: "bg-warn-soft text-warn-on-soft",
  ok: "bg-ok-soft text-ok-on-soft",
};

export default function StatusPlate({
  tone = "accent", icon = null, title = null, single = false,
  actions = null, role = "status", live, label, className = "", children,
}) {
  return (
    <div
      className={cn(
        "status-plate flex w-full flex-wrap items-center gap-x-2.5 gap-y-2 rounded-card border border-line bg-surface px-2.5 py-2 text-ink shadow-panel",
        className,
      )}
      role={role} aria-live={live} aria-label={label}
    >
      {icon && (
        <div className={cn("status-icon grid size-7 shrink-0 place-items-center rounded-ctl", TONE_ICON[tone] ?? TONE_ICON.accent)} aria-hidden="true">
          {icon}
        </div>
      )}
      {single ? (
        <div className="status-text min-w-0 flex-1 text-[13px] font-semibold break-words">{children}</div>
      ) : (
        <div className="status-text min-w-0 flex-1">
          {title && <strong className="block text-[13px] leading-tight font-bold break-words">{title}</strong>}
          <span className="mt-0.5 block text-xs leading-snug text-muted break-words">{children}</span>
        </div>
      )}
      {actions && <div className="status-actions ml-auto flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
    </div>
  );
}

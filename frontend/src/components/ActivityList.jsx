import { fmtWhen } from "../hooks/useActivityLog.js";
import { cn } from "../lib/utils.js";

// Shared activity timeline (sidebar card + mobile stats sheet section).
// Entries carry pre-rendered title/meta from the log; only the relative
// time is derived here. Clicking an entry jumps to its art.
export default function ActivityList({ entries, freshId, onJump, className }) {
  if (!entries.length) {
    return <p className="activity-empty">Nothing yet — add an art to start tracking.</p>;
  }
  return (
    <ol className={cn("activity-list", className)}>
      {entries.map((e, i) => {
        const fresh = e.id === freshId;
        const body = (
          <>
            <span className="activity-title">{e.title}</span>
            <span className="activity-meta">{fmtWhen(e.at)}{e.meta}</span>
          </>
        );
        return (
          <li
            key={e.id}
            className={cn("activity-item", fresh && "fresh")}
            ref={(el) => { el?.style.setProperty("--d", `${Math.min(i, 8) * 40}ms`); }}
          >
            <span className={cn("activity-dot", e.tone)} aria-hidden="true" />
            {e.artId && onJump ? (
              <button type="button" className="activity-copy activity-hit" onClick={() => onJump(e.artId)}>
                {body}
              </button>
            ) : (
              <span className="activity-copy">{body}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

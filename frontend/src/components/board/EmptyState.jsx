import { Plus } from "lucide-react";
import WplaceLogo from "../WplaceLogo.jsx";
import { Button } from "../ui/button.jsx";

// The board with nothing on it yet: the wordmark, one real button (the same action as the app
// bar's Add), and — on the first run only — the three gestures that are not obvious from looking.
export default function EmptyState({ onAdd, hints }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[2] grid place-content-center justify-items-center gap-2 p-5 text-center">
      <span className="board-empty-title inline-flex items-center gap-2.5 font-display text-3xl text-ink">
        <WplaceLogo className="size-8 shrink-0 object-contain [image-rendering:pixelated]" />
        Gridplace
      </span>
      <p className="m-0 max-w-80 text-xs leading-relaxed text-muted">
        <strong className="mb-0.5 block font-display text-[15px] font-bold text-ink">Pin your first art</strong>
        Add a .wplace file or drop it here.
      </p>
      <Button type="button" variant="default" size="lg" className="pointer-events-auto mt-1" aria-label="Add art" onClick={onAdd}>
        <Plus data-icon="inline-start" />
        Add art
      </Button>
      {hints && (
        <ul className="m-0 flex list-none flex-wrap justify-center gap-1.5 p-0" aria-label="Board gestures">
          <li className="rounded-chip border border-line px-1.5 py-0.5 text-[11px] text-muted">drag to arrange</li>
          <li className="rounded-chip border border-line px-1.5 py-0.5 text-[11px] text-muted">a corner to resize</li>
          <li className="board-hint-compare rounded-chip border border-line px-1.5 py-0.5 text-[11px] text-muted"><kbd>C</kbd> to compare</li>
        </ul>
      )}
    </div>
  );
}

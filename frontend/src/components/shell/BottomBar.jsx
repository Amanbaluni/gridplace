import { Command, FolderOpen, Layers, LayoutGrid, Plus } from "lucide-react";
import { cn } from "../../lib/utils.js";

// Phone bottom bar (plan §4.2): the five primary destinations, labelled,
// 44px+ targets, safe-area padded. Everything else (Undo, Compare,
// Appearance, Shortcuts) lives in the command palette behind "More".
// Rendered always; hidden at md+ where the app bar carries those actions.
export default function BottomBar({ artsCount, dockVisible, onAdd, onToggleArts, onToggleLayout, onFiles, onOpenPalette, onToolsClick }) {
  const item = (label, Icon, onClick, opts = {}) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      aria-label={opts.ariaLabel ?? label}
      aria-pressed={opts.pressed}
      className={cn(
        "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-ctl px-1 text-[10px] leading-tight font-semibold",
        opts.primary ? "text-accent" : opts.pressed ? "bg-accent-soft text-accent-on-soft-hi" : "text-muted active:bg-surface-2",
      )}
    >
      <span className="relative">
        <Icon className="size-5" />
        {opts.badge != null && opts.badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 inline-flex min-w-4 items-center justify-center rounded-pill bg-accent px-0.5 text-[9px] font-bold text-accent-ink tabular-nums" aria-hidden="true">
            {opts.badge}
          </span>
        )}
      </span>
      {label}
    </button>
  );

  return (
    <nav
      data-testid="bottom-bar"
      aria-label="Primary"
      className="crt-sheet fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface text-ink shadow-sm md:hidden"
      onClick={onToolsClick}
    >
      <div className="flex items-stretch gap-1 px-2 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))]">
        {item("Add", Plus, onAdd, { primary: true, ariaLabel: "Add art", pressed: undefined })}
        {item("Arts", Layers, onToggleArts, { ariaLabel: `My arts, ${artsCount} arts`, badge: artsCount })}
        {item("Layout", LayoutGrid, onToggleLayout, { pressed: dockVisible, ariaLabel: "Toggle layout dock" })}
        {item("Files", FolderOpen, onFiles, { ariaLabel: "Export or import board" })}
        {item("More", Command, onOpenPalette, { ariaLabel: "Open command palette" })}
      </div>
    </nav>
  );
}

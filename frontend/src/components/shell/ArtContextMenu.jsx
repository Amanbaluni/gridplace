import { useEffect, useRef } from "react";
import { BarChart3, Trash2, ZoomIn } from "lucide-react";
import { useBackLayer } from "../../hooks/useBackLayer.js";
import { cn } from "../../lib/utils.js";

// Right-click / long-press menu for one art (plan §4.4.3). A Back layer:
// Esc/Back and outside presses close it, focus returns to the board.
export default function ArtContextMenu({ x, y, artName, canStats, onZoom, onStats, onDelete, onClose }) {
  const rootRef = useRef(null);
  const itemRefs = useRef([]);
  useBackLayer(true, onClose);

  useEffect(() => {
    const opener = document.activeElement;   // focus returns here on close (the ⋯ button, or the board)
    const raf = requestAnimationFrame(() => itemRefs.current[0]?.focus({ preventScroll: true }));
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", onPointerDown);
      if (opener instanceof HTMLElement && opener !== document.body && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [onClose]);

  const items = [
    { label: "Zoom to art", Icon: ZoomIn, run: onZoom },
    ...(canStats ? [{ label: "Statistics", Icon: BarChart3, run: onStats }] : []),
    { label: "Delete art", Icon: Trash2, run: onDelete, danger: true },
  ];

  const onKeyDown = (e) => {
    const els = itemRefs.current.filter(Boolean);
    const idx = els.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); els[(idx + 1) % els.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); els[(idx - 1 + els.length) % els.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); els[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); els[els.length - 1]?.focus(); }
  };

  const left = Math.min(x, window.innerWidth - 232);
  const top = Math.min(y, window.innerHeight - 160);

  return (
    <div
      ref={(el) => {
        rootRef.current = el;
        if (el) { el.style.setProperty("left", `${left}px`); el.style.setProperty("top", `${top}px`); }
      }}
      role="menu"
      aria-label={`Actions for ${artName}`}
      onKeyDown={onKeyDown}
      className="crt-sheet ctx-in fixed z-[95] w-56 rounded-[12px] border border-line bg-surface p-1.5 text-ink shadow-panel"
    >
      <p className="truncate px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wide text-muted uppercase">{artName}</p>
      {items.map((item, i) => {
        const Icon = item.Icon;
        return (
          <button
            key={item.label}
            ref={(el) => { itemRefs.current[i] = el; }}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={cn(
              "flex min-h-11 w-full items-center gap-2.5 rounded-ctl px-2.5 text-left text-sm font-medium hover:bg-surface-2 focus-visible:bg-surface-2",
              item.danger && "text-danger-on-soft hover:bg-danger-soft",
            )}
            onClick={() => { item.run(); onClose(); }}
          >
            <Icon className="size-4 shrink-0" />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

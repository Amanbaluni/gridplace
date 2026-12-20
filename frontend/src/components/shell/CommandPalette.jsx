import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useDialog } from "../../hooks/useBackLayer.js";
import { cn } from "../../lib/utils.js";

// Ctrl/Cmd+K command palette (plan §4.4.2): fuzzy list over the same
// callbacks the app bar/dock buttons use. APG combobox/listbox wiring:
// arrows move the active option, Enter runs it, Esc/Back closes (via the
// useDialog shell). Backdrop reuses .modal-backdrop until Phase 3 restyles
// every dialog; the panel itself is new Tailwind.
export default function CommandPalette({ commands, onClose }) {
  const dialogRef = useDialog(onClose);
  const inputRef = useRef(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => `${c.label} ${c.hint ?? ""}`.toLowerCase().includes(q));
  }, [commands, query]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, []);
  // query changes reset the active option in the input handler below

  const run = (cmd) => {
    if (!cmd || cmd.disabled) return;
    cmd.run();
    onClose();
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, filtered.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(Math.max(0, filtered.length - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); run(filtered[active]); }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Commands"
        className="crt-sheet mt-[10vh] w-[min(560px,92vw)] self-start overflow-hidden rounded-card border border-line bg-surface text-ink shadow-panel outline-none"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search className="size-4 shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="cmd-listbox"
            aria-activedescendant={filtered[active] ? `cmd-${filtered[active].id}` : undefined}
            aria-label="Search commands"
            placeholder="Search commands…"
            className="min-h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
          <kbd className="shrink-0">esc</kbd>
        </div>
        {filtered.length ? (
          <ul id="cmd-listbox" role="listbox" aria-label="Commands" className="max-h-[50dvh] overflow-y-auto p-1.5">
            {filtered.map((cmd, i) => {
              const Icon = cmd.icon;
              const isActive = i === active;
              return (
                <li
                  key={cmd.id}
                  id={`cmd-${cmd.id}`}
                  role="option"
                  aria-selected={isActive}
                  aria-disabled={cmd.disabled || undefined}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => run(cmd)}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-ctl px-2.5 text-sm",
                    isActive && !cmd.disabled && "bg-accent-soft text-accent-on-soft-hi",
                    cmd.disabled && "cursor-default opacity-45",
                  )}
                >
                  {Icon && <Icon className="size-4 shrink-0" />}
                  <span className="flex-1 font-medium">{cmd.label}</span>
                  {cmd.hint && <span className="text-xs text-muted">{cmd.hint}</span>}
                  {cmd.shortcut && <kbd className="shrink-0">{cmd.shortcut}</kbd>}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted">No matching commands</p>
        )}
      </div>
    </div>
  );
}

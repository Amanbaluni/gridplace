import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, Search } from "lucide-react";
import { useDialog } from "../../hooks/useBackLayer.js";
import { ModalBackdrop } from "../ui/modal.jsx";
import { cn } from "../../lib/utils.js";

// Ctrl/Cmd+K command palette: grouped, tokenised AND-substring search over
// the manifest BoardPage builds (same callbacks the shell buttons use).
// APG combobox/listbox wiring: arrows wrap, Enter runs, Esc/Back closes.
export default function CommandPalette({ commands, onClose }) {
  const dialogRef = useDialog(onClose);
  const inputRef = useRef(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return commands;
    return commands.filter((c) => {
      const hay = `${c.label} ${c.hint ?? ""} ${c.group ?? ""}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [commands, query]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, []);

  // Keep the active option visible while arrowing through a long list.
  useEffect(() => {
    const id = filtered[active]?.id;
    if (id) document.getElementById(`cmd-${id}`)?.scrollIntoView({ block: "nearest" });
  }, [active, filtered]);

  const run = (cmd) => {
    if (!cmd || cmd.disabled) return;
    onClose();   // close first (prototype order): the command's own dialog then owns focus
    cmd.run();
  };

  const onKeyDown = (e) => {
    if (!filtered.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % filtered.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + filtered.length) % filtered.length); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(filtered.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); run(filtered[active]); }
  };

  return (
    <ModalBackdrop onClose={onClose} className="palette-backdrop">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Commands"
        className="crt-sheet palette-in w-[min(100%,560px)] max-h-[min(72dvh,640px)] overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-panel outline-none"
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
            className="min-h-12 w-full bg-transparent text-[15px] outline-none placeholder:text-muted"
          />
          <kbd className="shrink-0">esc</kbd>
        </div>
        {filtered.length ? (
          <ul id="cmd-listbox" role="listbox" aria-label="Commands" className="max-h-[50dvh] overflow-y-auto p-1.5">
            {filtered.map((cmd, i) => {
              const Icon = cmd.icon;
              const isActive = i === active;
              const groupHead = cmd.group && filtered[i - 1]?.group !== cmd.group ? cmd.group : null;
              return (
                <Fragment key={cmd.id}>
                  {groupHead && (
                    <li aria-hidden="true" className="px-2.5 pt-2 pb-1 text-[10px] font-bold tracking-wider text-muted uppercase">
                      {groupHead}
                    </li>
                  )}
                  <li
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
                    {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
                    <span className="flex-1 font-medium">
                      {cmd.group && <span className="sr-only">{cmd.group}: </span>}
                      {cmd.label}
                      {cmd.isOn && <span className="sr-only"> (on)</span>}
                    </span>
                    {cmd.isOn && <Check className="size-4 shrink-0 text-accent-hi" aria-hidden="true" />}
                    {cmd.hint && <span className="text-xs text-muted">{cmd.hint}</span>}
                    {cmd.shortcut && <kbd className="shrink-0">{cmd.shortcut}</kbd>}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted">No matching commands</p>
        )}
        <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11px] text-muted">
          <span className="kbd-hint"><kbd>↑↓</kbd> navigate</span>
          <span className="kbd-hint"><kbd>↵</kbd> run</span>
          <span className="kbd-hint"><kbd>esc</kbd> close</span>
          <span className="touch-hint">Tap a command to run it · type to filter</span>
        </div>
      </div>
    </ModalBackdrop>
  );
}

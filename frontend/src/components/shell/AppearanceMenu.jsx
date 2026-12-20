import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Monitor, Moon, Sun, SunMoon } from "lucide-react";
import { THEMES } from "../../theme/themeStore.js";
import { useBackLayer } from "../../hooks/useBackLayer.js";
import { Button } from "../ui/button.jsx";
import { cn } from "../../lib/utils.js";

// Theme registry (plan §5.3): adding a theme = add its id to THEMES in
// themeStore.js, its token blocks in themes.css, and a display name here.
const THEME_NAMES = { retro: "Retro CRT" };
const MODES = [
  { id: "auto", label: "Auto", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

// Visible appearance menu replacing the old handle long-press easter egg.
// APG menu pattern: opens with focus on the checked mode, arrows move,
// Esc/Back closes and returns focus to the trigger (plan §4.4.2).
export default function AppearanceMenu({ modeSetting, onModeChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const itemRefs = useRef([]);

  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  // Esc/Back arrive through backStack's capture listener (which stops the
  // event before the menu's own key handler), so focus return lives here.
  useBackLayer(open, () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    const raf = requestAnimationFrame(() => {
      const idx = Math.max(0, MODES.findIndex((m) => m.id === modeSetting));
      itemRefs.current[idx]?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, modeSetting]);

  const onMenuKeyDown = (e) => {
    const items = itemRefs.current.filter(Boolean);
    const idx = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
  };

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="lg"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Appearance: ${MODES.find((m) => m.id === modeSetting)?.label ?? "Auto"}. Theme Retro CRT`}
        title="Appearance · Alt+L cycles light/dark/auto"
        aria-keyshortcuts="Alt+L"
        onClick={() => setOpen((v) => !v)}
      >
        <SunMoon data-icon="inline-start" />
        <span className="hidden sm:inline">Appearance</span>
        <ChevronDown data-icon="inline-end" />
      </Button>
      {open && (
        <div
          role="menu"
          aria-label="Appearance"
          onKeyDown={onMenuKeyDown}
          className="crt-sheet absolute top-full right-0 z-50 mt-2 w-60 rounded-card border border-line bg-surface p-1.5 text-ink shadow-panel"
        >
          <p className="px-2 pt-1.5 pb-1 text-[11px] font-bold tracking-wide text-muted uppercase">Mode</p>
          {MODES.map((m, i) => {
            const Icon = m.Icon;
            const checked = m.id === modeSetting;
            return (
              <button
                key={m.id}
                ref={(el) => { itemRefs.current[i] = el; }}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                tabIndex={-1}
                className={cn(
                  "flex min-h-11 w-full items-center gap-2.5 rounded-ctl px-2.5 text-left text-sm font-medium hover:bg-surface-2 focus-visible:bg-surface-2",
                  checked && "bg-accent-soft text-accent-on-soft-hi",
                )}
                onClick={() => { onModeChange(m.id); close(); }}
              >
                <Icon className="size-4 shrink-0" />
                <span className="flex-1">{m.label}</span>
                {checked && <Check className="size-4 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
          <p className="px-2 pt-2 pb-1 text-[11px] font-bold tracking-wide text-muted uppercase">Theme</p>
          {THEMES.map((id) => (
            <div key={id} className="flex min-h-11 items-center gap-2.5 rounded-ctl bg-surface-2 px-2.5 text-sm font-medium" aria-current="true">
              <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                <i className="block size-3 rounded-full border border-line-strong bg-bg" />
                <i className="block size-3 rounded-full border border-line-strong bg-accent" />
                <i className="block size-3 rounded-full border border-line-strong bg-changed" />
              </span>
              <span className="flex-1">{THEME_NAMES[id] ?? id}</span>
              <Check className="size-4 shrink-0 text-accent" aria-hidden="true" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

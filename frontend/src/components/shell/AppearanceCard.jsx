import { useEffect, useRef } from "react";
import { ChevronDown, Monitor, Moon, Sun, X } from "lucide-react";
import { ACCENTS } from "../../theme/themeStore.js";
import { useBackLayer } from "../../hooks/useBackLayer.js";
import { useLatest } from "../../hooks/useLatest.js";
import { cn } from "../../lib/utils.js";

// Appearance popover card (prototype): docked beside its sidebar nav trigger,
// origin-aware placement recomputed on open/resize. Closes on outside press,
// Esc/Back (via backStack layer), or its close button; focus returns to the
// trigger. Contains Mode segmented control, the Theme switcher placeholder
// (single current theme; click reports via onThemeSoon), and Accent swatches.
const MODES = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "auto", label: "Auto", Icon: Monitor },
  { id: "dark", label: "Dark", Icon: Moon },
];
const THEME_LABEL = "Paper";
const ACCENT_LABELS = { cobalt: "Cobalt", ember: "Ember", moss: "Moss", plum: "Plum" };

export default function AppearanceCard({ open, onClose, onCloseQuiet, anchorRef, modeSetting, onModeChange, accent, onAccentChange, onThemeSoon }) {
  const cardRef = useRef(null);
  const modeRefs = useRef([]);
  const accentRefs = useRef([]);
  const onCloseQuietRef = useLatest(onCloseQuiet);

  useBackLayer(open, onClose);

  // Placement + outside-press only, keyed on open/anchor identity: callbacks are
  // read through refs so a parent re-render (new onClose identity) can never
  // re-place the card or steal focus back to the checked mode.
  useEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const card = cardRef.current, anchor = anchorRef.current;
      if (!card || !anchor) return;
      if (window.innerWidth <= 920) {
        card.style.left = "12px";
        card.style.right = "12px";
        card.style.width = "auto";
        card.style.top = "auto";
        card.style.bottom = "14px";
      } else {
        const r = anchor.getBoundingClientRect();
        card.style.right = "auto";
        card.style.width = "";
        card.style.left = `${Math.round(r.right + 12)}px`;
        card.style.bottom = "auto";
        card.style.top = `${Math.max(12, Math.min(r.top - 10, window.innerHeight - card.offsetHeight - 12))}px`;
      }
    };
    place();
    const onResize = () => place();
    window.addEventListener("resize", onResize);
    const onPointerDown = (e) => {
      const card = cardRef.current, anchor = anchorRef.current;
      if (card && !card.contains(e.target) && anchor && !anchor.contains(e.target)) onCloseQuietRef.current?.();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, anchorRef, onCloseQuietRef]);

  // Focus the checked mode once, on open (menu pattern from the old AppearanceMenu).
  useEffect(() => {
    if (!open) return undefined;
    const raf = requestAnimationFrame(() => {
      const idx = Math.max(0, MODES.findIndex((m) => m.id === modeSetting));
      modeRefs.current[idx]?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open transition only
  }, [open]);

  if (!open) return null;

  // Select-on-arrow like the toolbar radiogroups: arrows/Home/End move AND select.
  const onModeKeyDown = (e) => {
    const items = modeRefs.current.filter(Boolean);
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % items.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
    onModeChange(MODES[next].id);
  };

  const onAccentKeyDown = (e) => {
    const items = accentRefs.current.filter(Boolean);
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % items.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
    onAccentChange(ACCENTS[next]);
  };

  return (
    <div ref={cardRef} id="appearanceCard" role="dialog" aria-modal="false" aria-label="Appearance" className="appearance-card">
      <div className="side-card-head" ref={(el) => { el?.style.setProperty("margin-bottom", "12px"); }}>
        <span className="side-label">Appearance</span>
        <button type="button" className="icon-btn sm" id="appearanceClose" aria-label="Close appearance" onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>
      <div className="mode-seg" role="radiogroup" aria-label="Appearance mode" onKeyDown={onModeKeyDown}>
        {MODES.map((m, i) => {
          const Icon = m.Icon;
          const checked = m.id === modeSetting;
          return (
            <button
              key={m.id}
              ref={(el) => { modeRefs.current[i] = el; }}
              type="button"
              role="radio"
              tabIndex={checked ? 0 : -1}
              aria-checked={checked}
              aria-label={m.label}
              data-testid={`appearance-mode-${m.id}`}
              onClick={() => onModeChange(m.id)}
            >
              <Icon className="size-[13px]" />{m.label}
            </button>
          );
        })}
      </div>
      <div className="theme-row">
        <span className="side-label" id="themeLabel">Theme</span>
        <button type="button" className="theme-btn" id="themeSwitcher" aria-describedby="themeLabel" onClick={onThemeSoon}>
          <span className="theme-sw" aria-hidden="true" />{THEME_LABEL}<ChevronDown className="size-3.5" />
        </button>
      </div>
      <div className="accent-row">
        <span className="side-label" id="accentLabel">Accent</span>
        <div className="swatches" role="radiogroup" aria-labelledby="accentLabel" onKeyDown={onAccentKeyDown}>
          {ACCENTS.map((a, i) => (
            <button
              key={a}
              ref={(el) => { accentRefs.current[i] = el; }}
              type="button"
              className={cn("accent-dot", `sw-${a}`)}
              role="radio"
              tabIndex={accent === a ? 0 : -1}
              aria-checked={accent === a}
              aria-label={`${ACCENT_LABELS[a]} accent`}
              title={ACCENT_LABELS[a]}
              data-testid={`accent-${a}`}
              onClick={() => onAccentChange(a)}
            />
          ))}
        </div>
      </div>
      <p className="appearance-note">More themes are on the way.</p>
    </div>
  );
}

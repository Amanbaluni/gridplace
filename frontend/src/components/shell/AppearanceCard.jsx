import { useEffect, useRef } from "react";
import { Monitor, Moon, Sun, X } from "lucide-react";
import { PALETTES } from "../../theme/themeStore.js";
import { useBackLayer } from "../../hooks/useBackLayer.js";
import { useLatest } from "../../hooks/useLatest.js";
import { cn } from "../../lib/utils.js";

// Appearance popover card (prototype): docked beside its sidebar nav trigger,
// origin-aware placement recomputed on open/resize. Closes on outside press,
// Esc/Back (via backStack layer), or its close button; focus returns to the
// trigger. Contains Mode segmented control and whole-app Palette swatches
// (styles/palettes.css token blocks; Paper is the default palette).
const MODES = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "auto", label: "Auto", Icon: Monitor },
  { id: "dark", label: "Dark", Icon: Moon },
];

export default function AppearanceCard({ open, onClose, onCloseQuiet, anchorRef, modeSetting, onModeChange, palette, onPaletteChange }) {
  const cardRef = useRef(null);
  const modeRefs = useRef([]);
  const paletteRefs = useRef([]);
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

  const onPaletteKeyDown = (e) => {
    const items = paletteRefs.current.filter(Boolean);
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
    onPaletteChange(PALETTES[next].id);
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
      <div className="palette-row">
        <span className="side-label" id="paletteLabel">Palette</span>
        <div className="palette-grid" role="radiogroup" aria-labelledby="paletteLabel" onKeyDown={onPaletteKeyDown}>
          {PALETTES.map((p, i) => (
            <button
              key={p.id}
              ref={(el) => {
                paletteRefs.current[i] = el;
                if (el) {
                  const n = p.swatch.length;
                  el.style.setProperty("background", `conic-gradient(${p.swatch.map((c, j) => `${c} ${(j / n).toFixed(3)}turn ${((j + 1) / n).toFixed(3)}turn`).join(", ")})`);
                }
              }}
              type="button"
              className="palette-swatch"
              role="radio"
              tabIndex={palette === p.id ? 0 : -1}
              aria-checked={palette === p.id}
              aria-label={`${p.label} palette`}
              title={p.label}
              data-testid={`palette-${p.id}`}
              onClick={() => onPaletteChange(p.id)}
            />
          ))}
        </div>
      </div>
      <p className="appearance-note">Whole-app palettes from maxibestof.one</p>
    </div>
  );
}

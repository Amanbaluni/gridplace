import { useEffect, useRef } from "react";
import { THEMES } from "../theme/themeStore.js";
import { CheckIcon, ModeAutoIcon, ModeDarkIcon, ModeLightIcon, UndoIcon } from "./Icons.jsx";

const THEME_NAMES = { atelier: "Atelier", drafting: "Drafting", pixel: "Pixel", swiss: "Swiss", retro: "Retro CRT" };
const MODE_ICONS = { auto: ModeAutoIcon, light: ModeLightIcon, dark: ModeDarkIcon };
const MODE_LABELS = { auto: "Auto", light: "Light", dark: "Dark" };
const NEXT_MODE = { auto: "light", light: "dark", dark: "auto" };

// The handle's easter egg: one global mode toggle on top, then the five themes as whole-row
// buttons, each row styled in its own theme (see [data-row-theme] rules in themes.css) inside a
// container that follows the active theme. Non-modal: Esc/outside/hold-again close it (BoardPage).
export default function ThemePopover({ open, theme, modeSetting, onPickTheme, onCycleMode }) {
  const modeButtonRef = useRef(null);

  // Opening moves focus to the first option (the mode toggle); closing
  // returns it to whatever opened the popover (usually the handle).
  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    modeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) return null;

  const ModeIcon = MODE_ICONS[modeSetting] ?? ModeAutoIcon;
  const modeLabel = MODE_LABELS[modeSetting] ?? "Auto";
  const nextLabel = MODE_LABELS[NEXT_MODE[modeSetting] ?? "auto"];

  return (
    <div className="theme-popover" id="theme-popover" role="dialog" aria-label="Theme">
      <button
        ref={modeButtonRef}
        type="button"
        className="theme-mode-toggle"
        aria-label={modeSetting === "auto"
          ? `Mode: Auto (follows device for Auto). Activate for ${nextLabel}`
          : `Mode: ${modeLabel}. Activate for ${nextLabel}`}
        onClick={onCycleMode}
      >
        <span className="theme-mode-glyph" aria-hidden="true"><ModeIcon /></span>
        <span className="theme-mode-label">{modeLabel}</span>
        <span className="theme-mode-cycle" aria-hidden="true"><UndoIcon /></span>
      </button>
      {THEMES.map((id) => {
        const active = id === theme;
        return (
          <button
            key={id}
            type="button"
            className="theme-row"
            data-row-theme={id}
            aria-pressed={active}
            aria-label={`Theme: ${THEME_NAMES[id]}`}
            onClick={() => onPickTheme(id)}
          >
            <span className="theme-row-name">{THEME_NAMES[id]}</span>
            <span className="theme-swatches" aria-hidden="true">
              <i className="sw-bg" /><i className="sw-accent" /><i className="sw-changed" />
            </span>
            {active && (
              <span className="theme-row-check" aria-hidden="true"><CheckIcon /></span>
            )}
          </button>
        );
      })}
      <p className="theme-popover-foot">Outside / Esc / hold again closes</p>
    </div>
  );
}

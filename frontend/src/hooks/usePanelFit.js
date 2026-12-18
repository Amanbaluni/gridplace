import { useLayoutEffect } from "react";
import { fitPanelScale } from "../utils/panelFit.js";

// Keeps the tools panel inside the window by scaling it as one unit (see utils/panelFit.js).
// The scale is written straight to the DOM custom property on the panel's fit wrapper — never
// React state — and recomputed on resize/orientation, so a window drag reflows nothing and the
// handle and arts never move. The wrapper's bottom edge is scale-invariant (the transform
// origin is its bottom centre), so it can be read back on every resize.
export function usePanelFit(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => {
      const scale = fitPanelScale(window.innerWidth, el.getBoundingClientRect().bottom);
      el.style.setProperty("--tools-scale", String(scale));
    };
    apply();
    window.addEventListener("resize", apply);
    // A hover change (touch <-> mouse) moves the panel's bottom offset, hence its slot height.
    const hover = window.matchMedia("(hover: none)");
    hover.addEventListener?.("change", apply);
    return () => {
      window.removeEventListener("resize", apply);
      hover.removeEventListener?.("change", apply);
    };
  }, [ref]);
}

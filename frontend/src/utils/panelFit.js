// How far the tools panel must shrink to fit a window. The panel is drawn at one fixed
// design size (340x340) and scaled as a single unit — fonts, icons, borders and gaps all
// together — so it keeps its shape at any window size instead of reflowing or scrolling.
// Pure maths: the hook that applies it lives in hooks/usePanelFit.js.

export const PANEL_SIZE = 340;
// Breathing room the scaled panel always keeps from the window edges it is fitted against.
export const PANEL_GAP = 12;

// The scale (0..1) that fits a `panelSize` square into a window `viewportWidth` wide whose
// panel slot ends `panelBottomEdge` px below the viewport top (the 340px panel sits above
// the handle, so only the height above its bottom edge is available to it). Never upscale.
export function fitPanelScale(viewportWidth, panelBottomEdge, panelSize = PANEL_SIZE) {
  const availW = viewportWidth - 2 * PANEL_GAP;
  const availH = panelBottomEdge - PANEL_GAP;
  if (!(availW > 0) || !(availH > 0) || !(panelSize > 0)) return 0;
  return Math.min(1, availW / panelSize, availH / panelSize);
}

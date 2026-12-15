import { useEffect } from "react";

// The phone's on-screen keyboard covers the bottom of the page, and the layout viewport does not
// always shrink for it (iOS keeps it, Android Chrome by default only shrinks the visual viewport).
// The space it takes is measured here and written to `--kb-inset`, which the dialogs and the arts
// drawer use as extra bottom padding: the card lifts and shrinks so the field being typed into and
// the buttons under it stay above the keyboard.
//
// It is only measured while a text field has focus and only at a scale of 1: a pinch zoom also
// shrinks the visual viewport but it is not a keyboard, and the board re-lays itself out for it.
const TEXT_FIELD = 'input:not([type="file"]), textarea, [contenteditable="true"]';
const MIN_KEYBOARD_PX = 32;   // browser bars move the viewport by a few pixels; a keyboard is much more
const REVEAL_DELAY_MS = 300;  // let the keyboard finish sliding in before scrolling the field to it

export function useKeyboardInset() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;

    let frame = 0;
    let revealTimer = 0;

    const typedField = () => {
      const el = document.activeElement;
      if (!el?.matches?.(TEXT_FIELD) || viewport.scale > 1.01) return null;
      return el;
    };

    const measure = () => {
      frame = 0;
      const field = typedField();
      const covered = field
        ? Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
        : 0;
      const inset = covered > MIN_KEYBOARD_PX ? covered : 0;
      document.documentElement.style.setProperty("--kb-inset", `${inset}px`);

      // The card has already moved up by the time the keyboard settles; now bring the field itself
      // into the card's scroll box, with the heading and the buttons still around it.
      if (field) {
        clearTimeout(revealTimer);
        revealTimer = setTimeout(() => {
          if (document.activeElement === field) field.scrollIntoView({ block: "nearest", inline: "nearest" });
        }, REVEAL_DELAY_MS);
      }
    };

    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };

    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    window.addEventListener("focusin", schedule);
    window.addEventListener("focusout", schedule);
    measure();

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(revealTimer);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("focusin", schedule);
      window.removeEventListener("focusout", schedule);
      document.documentElement.style.removeProperty("--kb-inset");
    };
  }, []);
}

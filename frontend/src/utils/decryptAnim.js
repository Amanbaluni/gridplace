// Number decrypt-scramble (prototype refresh replay): each .dec-num's text
// scrambles through glyphs and resolves left→right over 82% of the pass.
// DOM/rAF only — the final text is always restored. If React re-renders a
// node with fresh text mid-animation (a recount landing during the pass),
// that node is yielded to React immediately: the animation must never
// overwrite newer data with the stale captured final.
const GLYPHS = "0123456789#%&@$*+=?<>[]{}!/\\|";
const countTokens = new WeakMap();

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function animateDecrypt(root, duration = 900) {
  if (!root || prefersReducedMotion()) return;
  const nodes = [...root.querySelectorAll(".dec-num")];
  const finals = new Map(nodes.map((el) => [el, el.textContent]));
  const lastWritten = new Map(nodes.map((el) => [el, el.textContent]));
  const yielded = new Set();
  const start = performance.now();
  const frame = (now) => {
    if (!root.isConnected) return;
    const t = Math.min(1, (now - start) / duration);
    let done = true;
    for (const el of nodes) {
      if (yielded.has(el)) continue;
      // React (or anything else) changed the text under us: yield this node.
      if (el.textContent !== lastWritten.get(el)) { yielded.add(el); continue; }
      const final = finals.get(el);
      if (t >= 1) { el.textContent = final; lastWritten.set(el, final); continue; }
      done = false;
      const resolveAt = Math.floor(final.length * 0.82 * t);
      let out = final.slice(0, resolveAt);
      for (let i = resolveAt; i < final.length; i++) {
        const ch = final[i];
        out += /\s|[.,%·×/-]/.test(ch) ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      }
      el.textContent = out;
      lastWritten.set(el, out);
    }
    if (!done) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function countUpText(el, finalLabel, duration = 650) {
  if (!el || prefersReducedMotion()) return;
  const token = (countTokens.get(el) ?? 0) + 1;
  countTokens.set(el, token);
  const target = parseFloat(finalLabel) || 0;
  const decimals = finalLabel.match(/\.(\d+)%/)?.[1].length ?? 0;
  const start = performance.now();
  const frame = (now) => {
    if (!el.isConnected || countTokens.get(el) !== token) return;
    const t = Math.min(1, (now - start) / duration);
    if (t >= 1) { el.textContent = finalLabel; return; }
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = `${(target * eased).toFixed(decimals)}%`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

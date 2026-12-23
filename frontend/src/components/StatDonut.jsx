import { useEffect, useRef } from "react";
import { countUpText, prefersReducedMotion } from "../utils/decryptAnim.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Completion donut (prototype): SVG pathLength 100 segments in
// completed/incorrect/unpainted order, gap 1.2, sequential draw-in,
// centre count-up, hover radial pop handled by CSS via [data-hl] on the
// completion section (set by StatsView delegation).
export default function StatDonut({ completed = 0, incorrect = 0, unpainted = 0, highlight, redrawKey = 0, onHighlight }) {
  const total = completed + incorrect + unpainted;
  const pct = total ? (completed / total) * 100 : 0;
  const pctLabel = pct >= 99.95 ? "100%" : `${pct.toFixed(1)}%`;
  const strongRef = useRef(null);
  const rootRef = useRef(null);
  const defs = [
    { key: "completed", cls: "ok", value: completed },
    { key: "incorrect", cls: "bad", value: incorrect },
    { key: "unpainted", cls: "neutral", value: unpainted },
  ];
  const segs = total > 0 ? defs.filter((s) => s.value > 0) : [];
  const multi = segs.length > 1;
  const gap = multi ? 1.2 : 0;
  let cursor = 0;
  const circles = segs.map((s) => {
    const share = clamp((s.value / total) * 100, 0, 100);
    const draw = multi ? Math.max(share - gap, 0.5) : 100;
    const start = cursor + gap / 2;
    cursor += share;
    const dash = multi ? `${draw.toFixed(2)} ${(100 - draw).toFixed(2)}` : "100 100";
    const offset = multi ? String(-start) : "0";
    const midRad = ((start + share / 2) / 100) * Math.PI * 2;
    const dx = multi ? (Math.sin(midRad) * 2.2).toFixed(1) : "0";
    const dy = multi ? (-Math.cos(midRad) * 2.2).toFixed(1) : "0";
    return { ...s, dash, offset, dx, dy };
  });

  // Sequential draw-in on mount / values change / refresh nonce. Driven by
  // WAAPI rather than a style-flip + CSS transition: the flip (set "0 100",
  // restore next frame) coalesces in the style engine and never interpolates,
  // while WAAPI keyframes always sweep per segment with their own delays.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) return undefined;
    const els = [...root.querySelectorAll(".ring-seg")];
    els.forEach((s, i) => {
      s.getAnimations().forEach((a) => a.cancel());
      s.animate(
        [{ strokeDasharray: "0 100" }, { strokeDasharray: s.dataset.draw }],
        { duration: 550, delay: i * (redrawKey ? 80 : 110), easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" },
      );
    });
    if (strongRef.current) countUpText(strongRef.current, pctLabel, redrawKey ? 900 : 650);
    return undefined;
  }, [pctLabel, redrawKey, total]);

  const hlDef = highlight ? defs.find((d) => d.key === highlight) : null;
  const hlShare = hlDef && total ? `${((hlDef.value / total) * 100).toFixed(1)}%` : null;

  const incPct = total ? (incorrect / total) * 100 : 0;
  const unpPct = total ? (unpainted / total) * 100 : 0;

  return (
    <div className="stat-ring" ref={rootRef} role="img" aria-label={`Completed ${pct.toFixed(1)}%, incorrect ${incPct.toFixed(1)}%, unpainted ${unpPct.toFixed(1)}%`}>
      <svg viewBox="0 0 86 86" aria-hidden="true">
        <circle className="ring-bg" cx="43" cy="43" r="36" />
        {circles.map((s) => (
          <circle
            key={s.key}
            className={`ring-seg ${s.cls}`}
            data-seg={s.key}
            data-hl={s.key}
            data-draw={s.dash}
            cx="43" cy="43" r="36" pathLength="100"
            strokeDasharray={s.dash}
            strokeDashoffset={s.offset}
            ref={(el) => { el?.style.setProperty("--dx", `${s.dx}px`); el?.style.setProperty("--dy", `${s.dy}px`); }}
            onPointerEnter={() => onHighlight?.(s.key)}
            onPointerLeave={() => onHighlight?.(null)}
          />
        ))}
        {/* Invisible wide hit strokes: the visible segment thickens and pops
            radially on hover, which would otherwise move its painted stroke
            off the cursor at the inner edge and oscillate enter/leave. The
            hit zone stays put, so the highlight is stable anywhere on the arc. */}
        {circles.map((s) => (
          <circle
            key={`hit-${s.key}`}
            className="ring-hit"
            cx="43" cy="43" r="36" pathLength="100"
            strokeDasharray={s.dash}
            strokeDashoffset={s.offset}
            onPointerEnter={() => onHighlight?.(s.key)}
            onPointerLeave={() => onHighlight?.(null)}
          />
        ))}
      </svg>
      <div className="ring-center" aria-hidden="true">
        <strong key={hlShare ?? pctLabel} ref={strongRef}>{hlShare ?? pctLabel}</strong>
        <span key={hlDef ? hlDef.key : "complete"}>{hlDef ? hlDef.key : "complete"}</span>
      </div>
    </div>
  );
}

import { useRef, useState } from "react";
import { cn } from "../lib/utils.js";
import { fmtInt as fmt } from "../utils/format.js";

// Board overview (prototype): aggregates persisted per-art summaries only.
// Honest partial coverage: hero meta labels checked arts when not all arts
// have been counted. Stat buttons cycle selection through matching arts.
export default function BoardOverview({ arts, summaries, trackedIds = [], comparing, onPickArt, onToggleCompare }) {
  const [hl, setHl] = useState(null);
  const cycleRef = useRef({ complete: 0, progress: 0 });

  const entries = arts.map((a) => ({ art: a, s: summaries?.(a) ?? null })).filter((e) => e.s);
  const totals = entries.reduce((t, e) => ({
    comp: t.comp + e.s.completed, inc: t.inc + e.s.incorrect, unp: t.unp + e.s.unpainted,
    total: t.total + (e.s.targetPixels || e.art.width * e.art.height), count: entries.length,
  }), { comp: 0, inc: 0, unp: 0, total: 0, count: 0 });

  const pct = totals.total ? (totals.comp / totals.total) * 100 : 0;
  const pctLabel = pct >= 99.95 ? "100%" : `${pct.toFixed(1)}%`;
  const shareOf = (v) => (totals.total ? (v / totals.total) * 100 : 0);
  const parts = [
    { key: "ok", label: "Completed", val: totals.comp },
    { key: "bad", label: "Incorrect", val: totals.inc },
    { key: "neutral", label: "Unpainted", val: totals.unp },
  ].filter((p) => shareOf(p.val) > 0.01);

  const byStatus = (kind) => entries.filter(({ s, art }) => {
    const total = s.targetPixels || art.width * art.height;
    if (kind === "complete") return total > 0 && s.completed >= total;
    if (kind === "progress") return s.completed > 0 && s.completed < total;
    return false;
  });
  const completeList = byStatus("complete");
  const progressList = byStatus("progress");
  const trackedSet = trackedIds instanceof Set ? trackedIds : new Set(trackedIds ?? []);
  // Changed is known independently of summaries (ETag polls), so count it over
  // every art, not only the checked subset above.
  const changedList = arts.filter((art) => trackedSet.has(art._id));

  const cycle = (kind, list) => {
    if (!list.length) return;
    const idx = cycleRef.current[kind] % list.length;
    cycleRef.current[kind] = idx + 1;
    onPickArt?.(list[idx].art._id);
  };

  return (
    <section className="insp-section overview-section" data-hl={hl ?? undefined} aria-label="Board overview">
      <div className="section-head">
        <h3>Board overview</h3>
        <span className="section-meta">{arts.length} {arts.length === 1 ? "art" : "arts"}{entries.length < arts.length ? ` · checked ${entries.length}` : ""}</span>
      </div>
      <div className="ov-hero">
        <span className="ov-progress-value"><span className="dec-num">{pctLabel}</span></span>
        <span className="ov-progress-label">Board complete</span>
      </div>
      <p className="ov-progress-meta"><span className="dec-num">{fmt(totals.comp)}</span> of <span className="dec-num">{fmt(totals.total)}</span> px painted</p>
      <div className="stack-bar ov-bar" aria-hidden="true">
        {parts.map((p) => (
          <span
            key={p.key}
            className={p.key}
            data-hl={p.key}
            title={`${p.label} · ${fmt(p.val)} px · ${shareOf(p.val).toFixed(1)}%`}
            ref={(el) => { el?.style.setProperty("width", `${shareOf(p.val).toFixed(2)}%`); }}
            onPointerEnter={() => setHl(p.key)}
            onPointerLeave={() => setHl(null)}
          />
        ))}
      </div>
      <p className="ov-legend-line">
        {parts.map((p, i) => (
          <span key={p.key}>
            {i > 0 && <span className="ov-sep" aria-hidden="true">·</span>}
            <span
              className="ov-leg"
              data-hl={p.key}
              tabIndex={0}
              title={`${fmt(p.val)} pixels ${p.label.toLowerCase()}`}
              onPointerEnter={() => setHl(p.key)}
              onPointerLeave={() => setHl(null)}
              onFocus={() => setHl(p.key)}
              onBlur={() => setHl(null)}
            >
              <span className={cn("dot", p.key)} />{p.label} <span className="ov-leg-val">{shareOf(p.val) >= 99.95 ? "100%" : `${shareOf(p.val).toFixed(1)}%`}</span>
            </span>
          </span>
        ))}
      </p>
      <div className="ov-stats">
        <button type="button" className="ov-stat" disabled={!completeList.length} title="Show a completed art on the board" onClick={() => cycle("complete", completeList)}>
          <span className="ov-num tone-ok dec-num">{completeList.length}</span><span className="ov-lbl">Complete</span>
        </button>
        <button type="button" className="ov-stat" disabled={!progressList.length} title="Show an art in progress on the board" onClick={() => cycle("progress", progressList)}>
          <span className="ov-num dec-num">{progressList.length}</span><span className="ov-lbl">In progress</span>
        </button>
        <button type="button" className="ov-stat" aria-pressed={comparing} disabled={!changedList.length} title="Highlight arts that changed since the last check" onClick={onToggleCompare}>
          <span className="ov-num tone-compare dec-num">{changedList.length}</span><span className="ov-lbl">Changed</span>
        </button>
      </div>
    </section>
  );
}

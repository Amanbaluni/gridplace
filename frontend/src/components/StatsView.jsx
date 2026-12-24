import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, ExternalLink, Eye, EyeOff, RefreshCw } from "lucide-react";
import StatDonut from "./StatDonut.jsx";
import { animateDecrypt, prefersReducedMotion } from "../utils/decryptAnim.js";
import WplaceLogo from "./WplaceLogo.jsx";
import { paletteHex, paletteName } from "../board/model/wplacePalette.js";
import { artCenterLatLng } from "../board/model/location.js";
import { cn } from "../lib/utils.js";
import { fmtInt as fmt } from "../utils/format.js";

// Presentational art-stats block (prototype inspector art section): name,
// meta, status chips, donut+counts, wplace link + Refresh, colours stack +
// table. Fed exclusively by persisted summaries (InspectorPanel), which the
// stats scheduler keeps current in the background. Hide-finished remounts only
// the colours section (keyed wrapper) — nothing else re-renders its animation.
export default function StatsView({ art, data, updatedAt, isChanged, onRefresh, refreshDisabled, refreshBusy, onCopyHex, showName = true, variant = "panel" }) {
  const [hideFinished, setHideFinished] = useState(false);
  const [hl, setHl] = useState(null); // completed|incorrect|unpainted
  const [segHl, setSegHl] = useState(null); // colour stack segment index
  const rootRef = useRef(null);

  const total = data.targetPixels || art.width * art.height;
  const pct = data.percent ?? (total ? (data.completed / total) * 100 : 0);
  const status = data.completed >= total && total > 0
    ? { key: "complete", label: "Complete" }
    : data.completed > 0 ? { key: "progress", label: "In progress" } : { key: "idle", label: "Not started" };

  const mapHref = useMemo(() => {
    const { lat, lng } = artCenterLatLng(art);
    return `https://wplace.live/?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`;
  }, [art]);

  const allRows = useMemo(() => (data.perColor ?? [])
    .filter((r) => r.needed > 0)
    .sort((a, b) => b.remaining - a.remaining || b.needed - a.needed), [data.perColor]);

  const remainingSegs = allRows.filter((r) => r.remaining > 0);
  const remainingTotal = data.incorrect + data.unpainted;
  const rows = hideFinished ? allRows.filter((r) => r.remaining > 0) : allRows;

  const copyHex = (hex) => {
    if (!hex) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(hex).then(() => onCopyHex?.(hex, true)).catch(() => onCopyHex?.(hex, false));
    } else {
      onCopyHex?.(hex, false);
    }
  };

  // New counts landing (background poll) replay the decrypt scramble on
  // arrival — the first render of a summary never scrambles. A manual replay
  // that just fired covers this arrival (numbers swap plainly instead of a
  // second scramble), tracked via manualAtRef.
  const [manualNonce, setManualNonce] = useState(0);
  const manualAtRef = useRef(0);
  const prevUpdatedRef = useRef(updatedAt);
  useEffect(() => {
    const prev = prevUpdatedRef.current;
    prevUpdatedRef.current = updatedAt;
    if (updatedAt && prev !== undefined && updatedAt !== prev && !prefersReducedMotion()
      && Date.now() - manualAtRef.current >= 1500) {
      animateDecrypt(rootRef.current?.closest(".insp-scroll") ?? rootRef.current, 900);
    }
  }, [updatedAt]);

  // Manual Refresh: the full prototype replay fires at click time — sections
  // slide, badges pop, stack bars regrow, colour rows cascade, the donut
  // redraws (manualNonce as its redraw key) and every number in the inspector
  // decrypt-scrambles. The scheduler result then lands quietly.
  const handleRefreshClick = () => {
    const root = rootRef.current;
    manualAtRef.current = Date.now();
    setManualNonce((n) => n + 1);
    if (root && !prefersReducedMotion()) {
      [...root.children].forEach((el, i) => {
        el.animate?.(
          [{ opacity: 0, transform: "translateX(14px)" }, { opacity: 1, transform: "translateX(0)" }],
          { duration: 380, delay: i * 55, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" },
        );
      });
      root.querySelectorAll(".colour-table tbody tr").forEach((row, i) => {
        row.animate?.(
          [{ opacity: 0, transform: "translateX(10px)" }, { opacity: 1, transform: "translateX(0)" }],
          { duration: 360, delay: 120 + i * 35, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" },
        );
      });
      root.querySelectorAll(".insp-badge").forEach((badge, i) => {
        badge.animate?.(
          [{ opacity: 0, transform: "translateY(-4px) scale(.92)" }, { opacity: 1, transform: "none" }],
          { duration: 320, delay: 80 + i * 60, easing: "cubic-bezier(.34,1.4,.64,1)", fill: "backwards" },
        );
      });
      root.querySelectorAll(".stack-bar span").forEach((span, i) => {
        span.style.animation = "none";
        void span.offsetWidth;
        span.style.animation = "";
        span.style.animationDelay = `${i * 70}ms`;
        setTimeout(() => { span.style.animationDelay = ""; }, 1400);
      });
      animateDecrypt(root.closest(".insp-scroll") ?? root, 900);
    }
    onRefresh?.();
  };

  // The colour table shows whenever anything is painted on the template area — even if
  // nothing placed is correct yet (completed === 0 but incorrect > 0: the table lists what
  // the template needs, with every Left still full). The message replaces the table only
  // when the whole area is transparent (nothing painted at all).
  const nothingPainted = data.completed === 0 && data.incorrect === 0;

  return (
    <div ref={rootRef} className="stats-view" data-variant={variant}>
      {showName && (
        <div className="insp-art">
          <div className="insp-name" title={art.name}>{art.name}</div>
          <div className="insp-meta">{art.width} × {art.height} px <span className="meta-sep">·</span> <span className="dec-num">{fmt(total)}</span> pixels</div>
          <div className="insp-top insp-chips">
            <div className="insp-badges">
              <span className={cn("insp-badge pop-badge", status.key)} key={`st-${updatedAt ?? 0}`}><span className="dot" />{status.label}</span>
              {isChanged && <span className="insp-badge changed pop-badge" key={`ch-${updatedAt ?? 0}`}><span className="dot" />Changed</span>}
            </div>
            {updatedAt && <span className="insp-updated stats-updated">Updated {new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
          </div>
        </div>
      )}

      <section className="insp-section completion-section" data-hl={hl ?? undefined}>
        <div className="completion">
          <StatDonut completed={data.completed} incorrect={data.incorrect} unpainted={data.unpainted} highlight={hl} redrawKey={manualNonce > 0 ? `m${manualNonce}` : (updatedAt ?? 0)} onHighlight={setHl} />
          <dl className="counts">
            {[
              { key: "completed", label: "Completed", val: data.completed, dot: "ok", tone: "tone-ok" },
              { key: "incorrect", label: "Incorrect", val: data.incorrect, dot: "danger", tone: "tone-bad" },
              { key: "unpainted", label: "Unpainted", val: data.unpainted, dot: "neutral", tone: "tone-muted" },
            ].map((r) => (
              <div
                key={r.key}
                className={cn("count-row", hl === r.key && "is-hl")}
                data-hl={r.key}
                tabIndex={0}
                title={`${total ? ((r.val / total) * 100).toFixed(1) : "0.0"}% of all pixels`}
                onPointerEnter={() => setHl(r.key)}
                onPointerLeave={() => setHl(null)}
                onFocus={() => setHl(r.key)}
                onBlur={() => setHl(null)}
              >
                <dt><span className={cn("dot", r.dot)} />{r.label}</dt>
                <dd className={r.tone}><span className="dec-num">{fmt(r.val)}</span></dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="insp-foot">
          <a className="wplace-link" href={mapHref} target="_blank" rel="noreferrer" title="Open this art's location on wplace.live">
            <WplaceLogo className="size-[15px] shrink-0 object-contain [image-rendering:pixelated]" />
            View on wplace <ExternalLink className="ic" />
          </a>
          <button type="button" className="link-btn" data-action="recheck" aria-label="Refresh statistics" onClick={handleRefreshClick} disabled={refreshDisabled || refreshBusy}>
            <RefreshCw className={cn("ic", refreshBusy && "spin-once")} />{refreshBusy ? "Checking…" : "Refresh"}
          </button>
        </div>
      </section>

      <section key={hideFinished ? "h" : "s"} className="insp-section colours-section cols-anim-scoped">
        <div className="section-head">
          <h3>Colours</h3>
          <div className="section-tools">
            <span className="section-meta"><span className="dec-num">{fmt(remainingTotal)}</span> px left</span>
            <button
              type="button"
              className="hide-finished"
              aria-pressed={hideFinished}
              aria-label={hideFinished ? "Show finished colours" : "Hide finished colours"}
              title={hideFinished ? "Show finished colours" : "Hide finished colours"}
              onClick={() => {
                setHideFinished((v) => !v);
                // The section remounts on toggle: land focus on the new toggle (prototype).
                requestAnimationFrame(() => rootRef.current?.querySelector(".hide-finished")?.focus({ preventScroll: true }));
              }}
            >
              {hideFinished ? <EyeOff className="ic" /> : <Eye className="ic" />}
              <span className="sr-only">Hide finished</span>
            </button>
          </div>
        </div>

        {nothingPainted ? (
          <div className="colour-scroll colour-empty"><p className="muted-note">Nothing painted yet. The first check will list the colours you need.</p></div>
        ) : (
          <>
            {remainingSegs.length > 0 && (
            <div className="stack-bar" aria-hidden="true" onPointerLeave={() => setSegHl(null)}>
              {remainingSegs.map((r, i) => (
                <span
                  key={r.id}
                  data-i={i}
                  className={cn(segHl !== null && segHl !== i && "dim", segHl === i && "on")}
                  title={`${paletteName(r.id)} · ${fmt(r.remaining)} left`}
                  ref={(el) => {
                    el?.style.setProperty("width", `${remainingTotal ? (r.remaining / remainingTotal) * 100 : 0}%`);
                    el?.style.setProperty("background", paletteHex(r.id) ?? "transparent");
                  }}
                />
              ))}
            </div>
            )}
            <div className="colour-scroll">
              <table className="colour-table" aria-label="Colours">
                <thead><tr><th scope="col">Colour</th><th scope="col">Total</th><th scope="col">Left</th></tr></thead>
                <tbody>
                  {rows.length ? rows.map((r) => {
                    const segIndex = remainingSegs.findIndex((x) => x.id === r.id);
                    const active = segIndex !== -1;
                    const hex = paletteHex(r.id);
                    return (
                      <tr
                        key={r.id}
                        data-colour={paletteName(r.id)}
                        data-hex={hex}
                        {...(active ? { "data-i": segIndex } : {})}
                        title={`Click to copy ${hex}`}
                        onPointerEnter={() => setSegHl(active ? segIndex : null)}
                        onPointerLeave={() => setSegHl(null)}
                        onFocus={() => setSegHl(active ? segIndex : null)}
                        onBlur={() => setSegHl(null)}
                        onClick={() => hex && copyHex(hex)}
                      >
                        <td className="colour-cell">
                          <span className="colour-dot" ref={(el) => { el?.style.setProperty("background", hex ?? "transparent"); }} />
                          <span className="colour-id">
                            <span className="colour-name">{paletteName(r.id)}</span>
                            <span className="colour-sub">
                              <button
                                type="button"
                                className="colour-copy-btn"
                                aria-label={`Copy ${hex}`}
                                onClick={(e) => { e.stopPropagation(); if (hex) copyHex(hex); }}
                              >
                                <span className="colour-hex mono">{hex}</span><Copy className="copy-ic" aria-hidden="true" />
                              </button>
                            </span>
                          </span>
                        </td>
                        <td className="colour-total"><span className="dec-num">{fmt(r.needed)}</span></td>
                        <td className={cn("colour-rem", !active && "is-zero")}><span className="dec-num">{fmt(r.remaining)}</span></td>
                      </tr>
                    );
                  }) : (
                    <tr><td className="colour-empty-cell" colSpan="3"><p className="muted-note">Every colour is finished. Show finished colours to see the full list.</p></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      <span className="sr-only" aria-live="polite">{pct.toFixed(1)}% complete</span>
    </div>
  );
}

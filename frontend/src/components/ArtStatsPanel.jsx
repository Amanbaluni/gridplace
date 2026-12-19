import { useEffect, useMemo, useRef, useState } from "react";
import useArtStats from "../hooks/useArtStats.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import { paletteHex, paletteName } from "../board/model/wplacePalette.js";
import { artCenterLatLng } from "../board/model/location.js";
import { CloseIcon, RefreshIcon, WplaceIcon } from "./Icons.jsx";

const fmt = (n) => (n ?? 0).toLocaleString();

// Non-modal stats sheet for the focused art. Mounting it (via the Stats button
// in focused view) is the only thing that loads anything: template lookup,
// tile fetch and counting all start here, and unmounting aborts them.
export default function ArtStatsPanel({ art, onClose }) {
  const { status, result, progress, manualBusy, hasRecord, error, updatedAt, refresh, useStale, chooseFile } =
    useArtStats(art, true);
  const mapHref = useMemo(() => {
    const { lat, lng } = artCenterLatLng(art);
    return `https://wplace.live/?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`;
  }, [art]);
  const fileRef = useRef(null);
  const [hideFinished, setHideFinished] = useState(false);
  useBackLayer(true, onClose);

  // Opening moves focus to the panel's first available option; closing
  // returns it to the opener (BoardPage re-focuses the remounted Stats
  // button, which is unmounted while the panel is open).
  const openerRef = useRef(null);
  const sectionRef = useRef(null);
  useEffect(() => {
    openerRef.current = document.activeElement;
    const raf = requestAnimationFrame(() => {
      sectionRef.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  const colorRows = useMemo(() => {
    if (!result) return [];
    const rows = result.perColor
      .filter((r) => r.needed > 0) // only colours actually in the base art
      .sort((a, b) => b.remaining - a.remaining || b.needed - a.needed);
    return hideFinished ? rows.filter((r) => r.remaining > 0) : rows;
  }, [result, hideFinished]);

  const busy = status === "loading" || status === "snapping";
  const progressPct = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.done / progress.total) * 100))
    : null;
  const pickFile = () => fileRef.current?.click();
  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void chooseFile(file);
  };

  return (
    <section ref={sectionRef} className="art-stats" role="dialog" aria-modal="false" aria-label={`${art.name} statistics`}>
      <div className="art-stats-head">
        <div className="art-stats-title">
          <h2>{art.name}</h2>
          <small>
            {art.width} × {art.height}
            {result ? ` · ${fmt(result.targetPixels)} pixels` : ""}
          </small>
        </div>
        <div className="art-stats-head-actions">
          <button
            type="button"
            className="icon-btn art-stats-refresh"
            aria-label="Refresh statistics"
            title="Refresh statistics"
            onClick={refresh}
            disabled={busy || !result}
          >
            <RefreshIcon />
          </button>
          <button type="button" className="icon-btn" aria-label="Close statistics" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
      </div>

      <input ref={fileRef} type="file" accept=".wplace" onChange={onFile} hidden />

      {status === "needs-template" && (
        <div className="art-stats-note">
          <p>Choose this art’s .wplace template file once, and its colours will be remembered on this device for every future check.</p>
          <button type="button" className="btn" onClick={pickFile}>Choose template file</button>
        </div>
      )}

      {status === "stale" && (
        <div className="art-stats-note">
          <p>This template was captured with an older method. Re-drop its .wplace file to update it, or keep using the previous capture.</p>
          <div className="art-stats-actions">
            <button type="button" className="btn" onClick={pickFile}>Choose updated template</button>
            <button type="button" className="btn danger quiet" onClick={useStale}>Use previous anyway</button>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="art-stats-error" role="alert">
          <p>{error}</p>
          <div className="art-stats-actions">
            <button type="button" className="btn" onClick={() => (hasRecord ? refresh() : pickFile())}>Retry</button>
          </div>
        </div>
      )}

      {busy && (
        <div className="art-stats-progress">
          {(manualBusy || progress?.phase === "snapping") && (
            <div className="art-stats-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPct ?? undefined}>
              <span ref={(el) => { el?.style.setProperty("--pct", `${progressPct ?? 0}%`); }} />
            </div>
          )}
          <small>{progress?.phase === "snapping" ? "Matching template colours…" : "Counting pixels…"}</small>
        </div>
      )}

      {result && status !== "needs-template" && status !== "stale" && (
        <div className="art-stats-body" aria-live="polite">
          <div className="art-stats-percentrow">
            <div className="art-stats-percent">
              <span className="art-stats-percent-num">{result.percent.toFixed(1)}%</span>{" "}
              <span className="art-stats-percent-word">complete</span>
            </div>
            {updatedAt && (
              <small className="art-stats-updated">
                Updated {new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </small>
            )}
          </div>
          <div className="art-stats-bar art-stats-bar--main art-stats-segments" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(result.percent)} aria-label={`${result.percent.toFixed(1)} percent complete`}>
            <span className="seg-ok" ref={(el) => { el?.style.setProperty("--pct", `${result.percent}%`); }} />
            <span className="seg-danger" ref={(el) => { el?.style.setProperty("--pct", `${result.targetPixels ? (result.incorrect / result.targetPixels) * 100 : 0}%`); }} />
            <span className="seg-muted" ref={(el) => { el?.style.setProperty("--pct", `${result.targetPixels ? (result.unpainted / result.targetPixels) * 100 : 0}%`); }} />
          </div>
          <dl className="art-stats-counts">
            <div className="is-ok"><dt>Completed</dt><dd>{fmt(result.completed)}</dd></div>
            <div className="is-danger"><dt>Incorrect</dt><dd>{fmt(result.incorrect)}</dd></div>
            <div className="is-muted"><dt>Unpainted</dt><dd>{fmt(result.unpainted)}</dd></div>
          </dl>
          <p className="art-stats-mapline">
            <a className="art-stats-maplink" href={mapHref} target="_blank" rel="noreferrer">
              <WplaceIcon className="ic art-stats-wplace-ic" />
              View on wplace ↗
            </a>
          </p>
          <div className="art-stats-divider" aria-hidden="true" />
          <div className="art-stats-colors-tools">
            <label className="art-stats-toggle">
              <input type="checkbox" checked={hideFinished} onChange={(e) => setHideFinished(e.target.checked)} />
              Hide finished
            </label>
          </div>
          <table className="art-stats-table">
            <thead><tr><th scope="col">Colour</th><th scope="col">Hex</th><th scope="col">Total</th><th scope="col">Remaining</th></tr></thead>
            <tbody>
              {colorRows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <span
                      className="art-stats-swatch"
                      ref={(el) => { el?.style.setProperty("--swatch", paletteHex(row.id) ?? "transparent"); }}
                    />
                    {paletteName(row.id)}
                  </td>
                  <td className="art-stats-hex">{paletteHex(row.id)}</td>
                  <td>{fmt(row.needed)}</td>
                  <td>{fmt(row.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </section>
  );
}

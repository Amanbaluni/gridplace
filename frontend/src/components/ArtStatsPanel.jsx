import { useEffect, useMemo, useRef, useState } from "react";
import useArtStats from "../hooks/useArtStats.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import { paletteHex } from "../board/model/wplacePalette.js";
import { CloseIcon } from "./Icons.jsx";

const fmt = (n) => (n ?? 0).toLocaleString();
const signed = (n) => (n > 0 ? `+${fmt(n)}` : fmt(n));

// Non-modal stats sheet for the focused art. Mounting it (via the Stats button
// in focused view) is the only thing that loads anything: template lookup,
// tile fetch and counting all start here, and unmounting aborts them.
export default function ArtStatsPanel({ art, onClose }) {
  const { status, result, deltas, progress, error, updatedAt, refresh, useStale, chooseFile } =
    useArtStats(art, true);
  const fileRef = useRef(null);
  const [hideFinished, setHideFinished] = useState(false);
  useBackLayer(true, onClose);

  // Return focus to the Stats button (the opener) when the panel closes.
  const openerRef = useRef(null);
  useEffect(() => {
    openerRef.current = document.activeElement;
    return () => {
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  const colorRows = useMemo(() => {
    if (!result) return [];
    const rows = [...result.perColor].sort((a, b) => b.remaining - a.remaining || b.needed - a.needed);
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
    <section className="art-stats" role="dialog" aria-modal="false" aria-label={`${art.name} statistics`}>
      <div className="art-stats-head">
        <div className="art-stats-title">
          <h2>{art.name}</h2>
          <small>
            {art.width} × {art.height}
            {result ? ` · ${fmt(result.targetPixels)} target pixels` : ""}
          </small>
        </div>
        <button type="button" className="icon-btn" aria-label="Close statistics" onClick={onClose}>
          <CloseIcon />
        </button>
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
            <button type="button" className="btn" onClick={() => (result ? refresh() : pickFile())}>Retry</button>
          </div>
        </div>
      )}

      {busy && (
        <div className="art-stats-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPct ?? undefined}>
          <div className="art-stats-bar">
            <span ref={(el) => { el?.style.setProperty("--pct", `${progressPct ?? 0}%`); }} />
          </div>
          <small>{progress?.phase === "snapping" ? "Matching template colours…" : "Counting pixels…"}</small>
        </div>
      )}

      {result && status !== "needs-template" && status !== "stale" && (
        <div className="art-stats-body" aria-live="polite">
          <div className="art-stats-percent">{result.percent.toFixed(1)}% complete</div>
          <div className="art-stats-bar art-stats-bar--main" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(result.percent)}>
            <span ref={(el) => { el?.style.setProperty("--pct", `${result.percent}%`); }} />
          </div>
          <dl className="art-stats-counts">
            <div><dt>Completed</dt><dd>{fmt(result.completed)}</dd></div>
            <div><dt>Incorrect</dt><dd>{fmt(result.incorrect)}</dd></div>
            <div><dt>Unpainted</dt><dd>{fmt(result.unpainted)}</dd></div>
          </dl>
          {deltas && (
            <p className="art-stats-today">
              Today: {signed(deltas.completed)} correct · {signed(deltas.incorrect)} incorrect
              <small> net since first check today</small>
            </p>
          )}
          <div className="art-stats-colors-head">
            <h3>Colours remaining</h3>
            <label className="art-stats-toggle">
              <input type="checkbox" checked={hideFinished} onChange={(e) => setHideFinished(e.target.checked)} />
              Hide finished
            </label>
          </div>
          <table className="art-stats-table">
            <thead><tr><th scope="col">Colour</th><th scope="col">Needed</th><th scope="col">Done</th><th scope="col">Remaining</th></tr></thead>
            <tbody>
              {colorRows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <span
                      className="art-stats-swatch"
                      ref={(el) => { el?.style.setProperty("--swatch", paletteHex(row.id) ?? "transparent"); }}
                    />
                    <span className="art-stats-hex">{paletteHex(row.id)}</span>
                  </td>
                  <td>{fmt(row.needed)}</td>
                  <td>{fmt(row.done)}</td>
                  <td>{fmt(row.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="art-stats-foot">
        <small>{updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : ""}</small>
        <button type="button" className="btn" onClick={refresh} disabled={busy || !result}>
          Refresh now
        </button>
      </div>
    </section>
  );
}

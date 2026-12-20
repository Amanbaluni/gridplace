import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import useArtStats from "../hooks/useArtStats.js";
import { useBackLayer } from "../hooks/useBackLayer.js";
import { paletteHex, paletteName } from "../board/model/wplacePalette.js";
import { artCenterLatLng } from "../board/model/location.js";
import WplaceLogo from "./WplaceLogo.jsx";
import { Button } from "./ui/button.jsx";
import { cn } from "../lib/utils.js";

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

  const noteClass = "rounded-sheet border border-line bg-surface-2 px-3 py-2.5";
  const barTrack = "overflow-hidden rounded-pill bg-surface-3";

  return (
    <section
      ref={sectionRef}
      role="dialog"
      aria-modal="false"
      aria-label={`${art.name} statistics`}
      className="crt-sheet art-stats fixed top-[calc(64px+env(safe-area-inset-top))] right-[max(10px,env(safe-area-inset-right))] z-[70] flex max-h-[calc(100dvh-76px)] w-[min(400px,calc(100vw-20px))] flex-col gap-2.5 overflow-x-hidden overflow-y-auto rounded-card border border-line-strong bg-surface p-3.5 text-ink shadow-panel max-sm:right-2.5 max-sm:left-2.5 max-sm:w-auto max-sm:max-h-[calc(100dvh-84px)]"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="m-0 text-xl break-words">{art.name}</h2>
          <small className="text-sm whitespace-nowrap text-muted">
            {art.width} × {art.height}
            {result ? ` · ${fmt(result.targetPixels)} pixels` : ""}
          </small>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button" variant="ghost" size="icon"
            aria-label="Refresh statistics"
            title="Refresh statistics"
            onClick={refresh}
            disabled={busy || !result}
          >
            <RefreshCw className="size-4" />
          </Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Close statistics" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <input ref={fileRef} type="file" accept=".wplace" onChange={onFile} hidden />

      {status === "needs-template" && (
        <div className={noteClass}>
          <p className="mt-0 mb-2 text-sm">Choose this art’s .wplace template file once, and its colours will be remembered on this device for every future check.</p>
          <Button type="button" variant="outline" onClick={pickFile}>Choose template file</Button>
        </div>
      )}

      {status === "stale" && (
        <div className={noteClass}>
          <p className="mt-0 mb-2 text-sm">This template was captured with an older method. Re-drop its .wplace file to update it, or keep using the previous capture.</p>
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" variant="outline" onClick={pickFile}>Choose updated template</Button>
            <Button type="button" variant="ghost" className="text-danger-on-soft hover:bg-danger-soft hover:text-danger-on-soft" onClick={useStale}>Use previous anyway</Button>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="rounded-sheet border border-line-strong bg-surface-2 px-3 py-2.5" role="alert">
          <p className="mt-0 mb-2 text-sm">{error}</p>
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" variant="outline" onClick={() => (hasRecord ? refresh() : pickFile())}>Retry</Button>
          </div>
        </div>
      )}

      {busy && (
        <div>
          {(manualBusy || progress?.phase === "snapping") && (
            <div className={cn(barTrack, "mb-1.5 h-2")} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPct ?? undefined}>
              <span
                className="block h-full rounded-pill bg-accent"
                ref={(el) => { el?.style.setProperty("width", `${progressPct ?? 0}%`); }}
              />
            </div>
          )}
          <small className="text-sm text-muted">{progress?.phase === "snapping" ? "Matching template colours…" : "Counting pixels…"}</small>
        </div>
      )}

      {result && status !== "needs-template" && status !== "stale" && (
        <div aria-live="polite">
          <div className="flex items-baseline justify-between gap-2">
            <div className="leading-none text-ok">
              <span className="text-[28px] font-extrabold tabular-nums">{result.percent.toFixed(1)}%</span>{" "}
              <span className="ml-1 text-lg font-bold">complete</span>
            </div>
            {updatedAt && (
              <small className="text-sm whitespace-nowrap text-faint">
                Updated {new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </small>
            )}
          </div>
          <div
            className={cn(barTrack, "mt-2.5 mb-2.5 flex h-3")}
            role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(result.percent)} aria-label={`${result.percent.toFixed(1)} percent complete`}
          >
            <span className="block h-full bg-ok" ref={(el) => { el?.style.setProperty("width", `${result.percent}%`); }} />
            <span className="block h-full bg-danger" ref={(el) => { el?.style.setProperty("width", `${result.targetPixels ? (result.incorrect / result.targetPixels) * 100 : 0}%`); }} />
            <span className="block h-full bg-muted" ref={(el) => { el?.style.setProperty("width", `${result.targetPixels ? (result.unpainted / result.targetPixels) * 100 : 0}%`); }} />
          </div>
          <dl className="mt-2.5 grid grid-cols-3 gap-2">
            <div className="rounded-sheet border border-line px-1 py-1 text-center"><dt className="text-sm text-muted">Completed</dt><dd className="m-1 text-lg leading-tight font-bold whitespace-nowrap text-ok tabular-nums">{fmt(result.completed)}</dd></div>
            <div className="rounded-sheet border border-line px-1 py-1 text-center"><dt className="text-sm text-muted">Incorrect</dt><dd className="m-1 text-lg leading-tight font-bold whitespace-nowrap text-danger tabular-nums">{fmt(result.incorrect)}</dd></div>
            <div className="rounded-sheet border border-line px-1 py-1 text-center"><dt className="text-sm text-muted">Unpainted</dt><dd className="m-1 text-lg leading-tight font-bold whitespace-nowrap text-muted tabular-nums">{fmt(result.unpainted)}</dd></div>
          </dl>
          <p className="mt-3 mb-0 text-sm">
            <a className="inline-flex items-center gap-1.5 text-accent hover:underline" href={mapHref} target="_blank" rel="noreferrer">
              <WplaceLogo className="size-[15px] shrink-0 object-contain [image-rendering:pixelated]" />
              View on wplace ↗
            </a>
          </p>
          <div className="mt-4 mb-2 border-t-2 border-line-strong" aria-hidden="true" />
          <div className="mb-1 flex justify-end">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-muted">
              <input className="size-4 accent-accent" type="checkbox" checked={hideFinished} onChange={(e) => setHideFinished(e.target.checked)} />
              Hide finished
            </label>
          </div>
          <table className="w-full border-collapse text-sm">
            <thead><tr>
              <th scope="col" className="border-b border-line px-1.5 py-1.5 text-left">Colour</th>
              <th scope="col" className="border-b border-line px-1.5 py-1.5 text-right">Hex</th>
              <th scope="col" className="border-b border-line px-1.5 py-1.5 text-right">Total</th>
              <th scope="col" className="border-b border-line px-1.5 py-1.5 text-right">Remaining</th>
            </tr></thead>
            <tbody>
              {colorRows.map((row) => (
                <tr key={row.id}>
                  <td className="border-b border-line px-1.5 py-1.5 whitespace-nowrap">
                    <span
                      className="mr-[7px] inline-block size-3.5 align-[-2px] rounded border border-line-strong bg-[var(--swatch,transparent)]"
                      ref={(el) => { el?.style.setProperty("--swatch", paletteHex(row.id) ?? "transparent"); }}
                    />
                    {paletteName(row.id)}
                  </td>
                  <td className="border-b border-line px-1.5 py-1.5 text-right font-mono text-faint tabular-nums">{paletteHex(row.id)}</td>
                  <td className="border-b border-line px-1.5 py-1.5 text-right whitespace-nowrap text-faint tabular-nums">{fmt(row.needed)}</td>
                  <td className="border-b border-line px-1.5 py-1.5 text-right whitespace-nowrap text-faint tabular-nums">{fmt(row.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </section>
  );
}

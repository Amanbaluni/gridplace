import { useEffect, useRef } from "react";
import { ImageOff } from "lucide-react";
import StatsView from "../StatsView.jsx";
import BoardOverview from "../BoardOverview.jsx";
import ActivityList from "../ActivityList.jsx";
import { Button } from "../ui/button.jsx";
import { fmtInt } from "../../utils/format.js";

// Docked inspector: the selected art's stats are always visible (prototype) —
// the persisted summary renders instantly, and the stats scheduler
// (services/statsScheduler.js) keeps it current in the background: first-select
// computes, ETag hash polls for tracked arts, manual Refresh. This panel never
// fetches on mount beyond the scheduler's ensure (a no-op when the summary is
// already proven current); template problems surface inline instead of asking
// for a second click. Desktop column and mobile sheet share the content; the
// sheet variant drops the art name header and appends the activity section.
export default function InspectorPanel({
  arts, selectedArt, summaryForArt, trackedIds = [], comparing,
  onPickArt, onToggleCompare, onCopyHex,
  activityEntries, freshId, onActivityJump, variant = "panel",
  schedState, onEnsureStats, onForceStats, onCaptureTemplate, onUseStaleStats,
}) {
  const trackedSet = trackedIds instanceof Set ? trackedIds : new Set(trackedIds ?? []);
  const isSheet = variant === "sheet";
  const summary = selectedArt ? summaryForArt?.(selectedArt) : null;
  const summaryData = summary ? {
    completed: summary.completed, incorrect: summary.incorrect, unpainted: summary.unpainted,
    targetPixels: summary.targetPixels, percent: summary.percent, perColor: summary.perColor,
  } : null;
  const id = selectedArt?._id ?? null;
  const computing = !!id && !!schedState?.computingIds?.has(id);
  const progress = id ? schedState?.progress?.get(id) : null;
  const needs = id ? schedState?.needsTemplate?.get(id) : null;
  const error = id ? schedState?.errors?.get(id) : null;
  const fileRef = useRef(null);
  const schedReady = schedState !== null && schedState !== undefined;

  // Selecting an art backfills its counts if it has none (or they went stale).
  useEffect(() => {
    if (selectedArt && schedReady) onEnsureStats?.(selectedArt);
  }, [id, schedReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickFile = () => fileRef.current?.click();
  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file && selectedArt) void onCaptureTemplate?.(selectedArt, file);
  };

  const nameHeader = selectedArt ? (
    <div className="insp-art">
      <div className="insp-name" title={selectedArt.name}>{selectedArt.name}</div>
      <div className="insp-meta">
        {selectedArt.width} × {selectedArt.height} px <span className="meta-sep">·</span>{" "}
        {fmtInt(selectedArt.width * selectedArt.height)} pixels
      </div>
    </div>
  ) : null;

  return (
    <div className="insp-scroll" aria-label="Inspector">
      <input ref={fileRef} type="file" accept=".wplace" onChange={onFile} hidden />
      {summaryData ? (
        <>
          {isSheet && nameHeader}
          <StatsView
            key={selectedArt._id}
            art={selectedArt}
            data={summaryData}
            updatedAt={summary.updatedAt}
            isChanged={trackedSet.has(selectedArt._id)}
            onRefresh={() => onForceStats?.(selectedArt)}
            onCopyHex={onCopyHex}
            refreshBusy={computing}
            showName={!isSheet}
            variant={variant}
          />
          {error && (
            <p className="muted-note" role="alert">
              {error}{" "}
              <button type="button" className="link-btn" onClick={() => onForceStats?.(selectedArt)}>
                Retry
              </button>
            </p>
          )}
        </>
      ) : selectedArt && needs ? (
        <>
          {nameHeader}
          <div className="insp-section">
            {needs.stale ? (
              <>
                <p className="muted-note">
                  This template was captured with an older method. Re-drop its .wplace file to
                  update it, or keep using the previous capture.
                </p>
                <div className="insp-foot">
                  <Button type="button" variant="outline" size="xs" className="text-[11px]" onClick={pickFile}>Choose updated template</Button>
                  <Button type="button" variant="ghost" size="xs" className="text-[11px]" onClick={() => onUseStaleStats?.(selectedArt)}>
                    Use previous anyway
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="muted-note">
                  Choose this art’s .wplace template file once, and its colours will be
                  remembered on this device for every future check.
                </p>
                <div className="insp-foot">
                  <Button type="button" variant="outline" size="sm" onClick={pickFile}>Choose template file</Button>
                </div>
              </>
            )}
            {error && <p className="muted-note" role="alert">{error}</p>}
          </div>
        </>
      ) : selectedArt && computing ? (
        <>
          {nameHeader}
          <div className="insp-section" aria-busy="true">
            {progress?.total > 0 && (
              <div
                className="overflow-hidden rounded-pill bg-surface-3 mb-1.5 h-2"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round((progress.done / progress.total) * 100))}
              >
                <span
                  className="block h-full rounded-pill bg-accent"
                  ref={(el) => { el?.style.setProperty("width", `${Math.min(100, (progress.done / progress.total) * 100)}%`); }}
                />
              </div>
            )}
            <small className="text-sm text-muted">
              {progress?.phase === "snapping" ? "Matching template colours…" : "Counting pixels…"}
            </small>
          </div>
        </>
      ) : selectedArt ? (
        <>
          {nameHeader}
          <div className="insp-section">
            <p className="muted-note">
              {error || "Count this art’s pixels to see its completion, colours and board overview totals."}
            </p>
            <div className="insp-foot">
              <Button type="button" variant="outline" onClick={() => onForceStats?.(selectedArt)}>
                {error ? "Retry" : "Open statistics"}
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="insp-empty insp-art">
          <div className="empty-art" aria-hidden="true"><ImageOff className="size-6" /></div>
          <h3>No art selected</h3>
          <p className="muted-note">Pick an art on the board to see its completion, colours and the board overview.</p>
        </div>
      )}

      <BoardOverview
        arts={arts}
        summaries={summaryForArt}
        trackedIds={trackedSet}
        comparing={comparing}
        onPickArt={onPickArt}
        onToggleCompare={onToggleCompare}
      />

      {isSheet && (
        <section className="insp-section activity-section">
          <div className="section-head"><h3>Activity</h3><span className="section-meta">Today</span></div>
          <ActivityList entries={activityEntries ?? []} freshId={freshId} onJump={onActivityJump} />
        </section>
      )}
    </div>
  );
}

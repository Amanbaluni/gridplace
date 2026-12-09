import { useEffect, useRef, useState } from "react";
import { useBoard } from "../hooks/useBoard.js";
import { useViewportRatio } from "../hooks/useViewportRatio.js";
import Board from "../components/Board.jsx";
import MyArtsPanel from "../components/MyArtsPanel.jsx";
import UploadModal from "../components/UploadModal.jsx";
import DataModal from "../components/DataModal.jsx";
import ChangedPixelsFilter from "../components/ChangedPixelsFilter.jsx";
import { DiffIcon, LayersIcon, PlusIcon, SwapIcon } from "../components/Icons.jsx";
import "../styles/board.css";

const HIGHLIGHT_MS = 1500;

export default function BoardPage() {
  const viewportRatio = useViewportRatio();
  const { arts, tree, addArt, removeArt, updateLayout, exportBoard, importBoard } = useBoard(viewportRatio);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [isDockOpen, setIsDockOpen] = useState(false);   // only matters on touch screens; a mouse uses hover
  const [isShowingChanges, setIsShowingChanges] = useState(false);
  const [frontArtId, setFrontArtId] = useState(null);
  const [highlightedArtId, setHighlightedArtId] = useState(null);

  // a touch that lands anywhere outside the dock folds it away again
  useEffect(() => {
    if (!isDockOpen) return undefined;
    const onPress = (e) => { if (!e.target.closest(".dock-zone")) setIsDockOpen(false); };
    window.addEventListener("pointerdown", onPress);
    return () => window.removeEventListener("pointerdown", onPress);
  }, [isDockOpen]);

  const highlightTimer = useRef(0);
  useEffect(() => () => clearTimeout(highlightTimer.current), []);

  // Only the latest selection may switch the highlight off, so an older timer can't cut it short.
  function selectArt(id) {
    setFrontArtId(id);
    setHighlightedArtId(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedArtId(null), HIGHLIGHT_MS);
  }

  function deleteArt(art) {
    if (window.confirm(`Delete "${art.name}"?`)) removeArt(art._id);
  }

  // The imported board replaces everything, so forget which art was in front or highlighted.
  function handleImport(text) {
    importBoard(text);
    setFrontArtId(null);
    clearTimeout(highlightTimer.current);
    setHighlightedArtId(null);
  }

  return (
    <>
      <Board
        arts={arts}
        tree={tree}
        frontId={frontArtId}
        highlightedId={highlightedArtId}
        showChanges={isShowingChanges}
        onFront={setFrontArtId}
        onCommit={updateLayout}
      />

      <ChangedPixelsFilter />

      {/* Hidden below the screen edge. A mouse reveals it by hovering the handle; a finger taps it. */}
      <div className={isDockOpen ? "dock-zone shown" : "dock-zone"}>
        <button
          className="dock-handle"
          aria-label={isDockOpen ? "Hide tools" : "Show tools"}
          aria-expanded={isDockOpen}
          onClick={() => setIsDockOpen((open) => !open)}
        ><span /></button>
        <nav className="dock" aria-label="Board tools" onClick={(e) => e.target.closest("button") && setIsDockOpen(false)}>
          <button
            className={isShowingChanges ? "dock-btn is-on" : "dock-btn"}
            data-tip={isShowingChanges ? "Hide recent changes" : "Show recent changes"}
            aria-label="Highlight recent changes"
            aria-pressed={isShowingChanges}
            onClick={() => setIsShowingChanges((on) => !on)}
          ><DiffIcon /></button>
          <button className="dock-btn" data-tip="Export / import" aria-label="Export or import board" onClick={() => setIsDataOpen(true)}>
            <SwapIcon />
          </button>
          <button
            className="dock-btn"
            data-tip="My arts"
            aria-label="My arts"
            aria-expanded={isPanelOpen}
            onClick={() => setIsPanelOpen((open) => !open)}
          >
            <LayersIcon />
            {arts.length > 0 && <span className="badge">{arts.length}</span>}
          </button>
          <span className="dock-sep" />
          <button className="dock-add" aria-label="Add art" onClick={() => setIsUploadOpen(true)}>
            <PlusIcon /><span>Add art</span>
          </button>
        </nav>
      </div>

      <MyArtsPanel open={isPanelOpen} arts={arts} onClose={() => setIsPanelOpen(false)} onSelect={selectArt} onDelete={deleteArt} />

      {isUploadOpen && <UploadModal onClose={() => setIsUploadOpen(false)} onSave={addArt} />}

      {isDataOpen && (
        <DataModal onClose={() => setIsDataOpen(false)} onExport={exportBoard} onImport={handleImport} />
      )}
    </>
  );
}
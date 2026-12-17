import { useRef, useState } from "react";
import { useDialog } from "../hooks/useBackLayer.js";
import { downloadJson, readBoardFile } from "../services/boardFile.js";
import { CloseIcon, DownloadIcon, UploadIcon } from "./Icons.jsx";

// Lets the user save the whole board as a JSON file, or open one to pick arts from it.
// `onExport()` returns the file's text; `onImport(backup)` takes what readBoardFile made of a picked file.
export default function DataModal({ onClose, onExport, onImport }) {
  const fileInputRef = useRef(null);
  const [error, setError] = useState("");

  const dialogRef = useDialog(onClose);

  function handleExport() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;   // the user's own date, not UTC's
    downloadJson(onExport(), `gridplace-board-${today}.json`);
  }

  async function handleFileChange(e) {
    setError("");
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    try {
      onImport(await readBoardFile(file));   // throws if the file can't be used
      onClose();
    } catch (err) {
      setError(err.message || "Import failed.");
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} tabIndex={-1} className="modal modal-small" role="dialog" aria-modal="true" aria-labelledby="data-dialog-title">
        <h2 className="modal-title" id="data-dialog-title">Export or import</h2>

        {/* The actions and the error line stay OUTSIDE .modal-scroll: pressable controls inside a
            scroll region overflow it by exactly their press travel (scrollbar flash on press).
            Nothing here ever needs scrolling — the scroll region wraps nothing. */}
        <div className="data-actions">
          <button className="tile-btn" onClick={handleExport}><DownloadIcon /><span>Export</span></button>
          <button className="tile-btn" onClick={() => fileInputRef.current?.click()}><UploadIcon /><span>Import</span></button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          hidden
        />

        {error && <p className="error" role="alert">{error}</p>}
        {/* Last in DOM order (visually top-right, absolute): first Tab must reach Export/Import, not Close. */}
        <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </div>
    </div>
  );
}

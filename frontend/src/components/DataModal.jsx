import { useEffect, useRef, useState } from "react";
import { CloseIcon, DownloadIcon, UploadIcon } from "./Icons.jsx";

function downloadJson(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Lets the user save the whole board as a JSON file, or replace the board with one.
export default function DataModal({ onClose, onExport, onImport }) {
  const fileInputRef = useRef(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function handleExport() {
    const today = new Date().toISOString().slice(0, 10);
    downloadJson(onExport(), `gridplace-board-${today}.json`);
  }

  async function handleFileChange(e) {
    setError("");
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    const message = "Replace everything on the board with this file?";
    if (!window.confirm(message)) return;

    try {
      onImport(await file.text());   // throws if the file can't be used; the board is then untouched
      onClose();
    } catch (err) {
      setError(err.message || "Import failed.");
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-small" role="dialog" aria-modal="true" aria-label="Export or import">
        <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>

        <div className="data-actions">
          <button className="tile-btn" onClick={handleExport}><DownloadIcon /><span>Export</span></button>
          <button className="tile-btn" onClick={() => fileInputRef.current?.click()}><UploadIcon size={20} /><span>Import</span></button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          style={{ display: "none" }}
        />

        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

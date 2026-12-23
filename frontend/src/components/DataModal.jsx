import { useRef, useState } from "react";
import { ChevronRight, Download, Upload } from "lucide-react";
import { useDialog } from "../hooks/useBackLayer.js";
import { readBoardFile } from "../services/boardFile.js";
import { ErrorText, ModalBackdrop, ModalCard, ModalClose, ModalTitle } from "./ui/modal.jsx";

// Lets the user save the whole board as a JSON file, or open one to pick arts from it.
// `onExport()` performs the download itself (export gathers snapped templates
// asynchronously); `onImport(backup)` takes what readBoardFile made of a picked file.
export default function DataModal({ onClose, onExport, onImport }) {
  const fileInputRef = useRef(null);
  const [error, setError] = useState("");
  const dialogRef = useDialog(onClose);

  function handleExport() {
    void onExport();
  }

  async function handleFileChange(e) {
    setError("");
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      onImport(await readBoardFile(file));
      onClose();
    } catch (err) {
      setError(err.message || "Import failed.");
    }
  }

  const rowClass = "group flex w-full items-center gap-3 rounded-card border border-line bg-surface-2 px-3.5 py-3 text-left transition hover:border-line-strong hover:bg-surface-3 active:scale-[0.985]";
  const iconClass = "grid size-10 shrink-0 place-items-center rounded-ctl bg-accent-soft text-accent-on-soft-hi transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-105";

  return (
    <ModalBackdrop onClose={onClose}>
      <ModalCard dialogRef={dialogRef} className="w-[min(100%,380px)]" role="dialog" aria-modal="true" aria-labelledby="data-dialog-title">
        <ModalTitle id="data-dialog-title">Export or import</ModalTitle>

        <div className="grid gap-2">
          <button type="button" className={rowClass} aria-label="Export" onClick={handleExport}>
            <span className={iconClass} aria-hidden="true"><Download className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">Export board</span>
              <span className="block text-[12px] text-muted">Download a JSON backup of every art</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </button>
          <button type="button" className={rowClass} aria-label="Import" onClick={() => fileInputRef.current?.click()}>
            <span className={iconClass} aria-hidden="true"><Upload className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">Import backup</span>
              <span className="block text-[12px] text-muted">Choose arts from a backup file</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </button>
        </div>

        <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleFileChange} hidden />
        {error && <ErrorText>{error}</ErrorText>}
        <p className="mt-3 mb-0 text-[11px] text-muted">Backups keep your arts and layout. Checked template data travels with them when available.</p>
        <ModalClose onClose={onClose} />
      </ModalCard>
    </ModalBackdrop>
  );
}

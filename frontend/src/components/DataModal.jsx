import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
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
      onImport(await readBoardFile(file));   // throws if the file can't be used
      onClose();
    } catch (err) {
      setError(err.message || "Import failed.");
    }
  }

  const tileClass = "grid justify-items-center gap-2 rounded-ctl border border-line bg-surface-2 px-3 py-4 text-xs font-semibold text-ink transition-colors hover:border-line-strong hover:bg-surface-3 active:translate-y-px";

  return (
    <ModalBackdrop onClose={onClose}>
      <ModalCard dialogRef={dialogRef} className="w-[min(100%,380px)]" role="dialog" aria-modal="true" aria-labelledby="data-dialog-title">
        <ModalTitle id="data-dialog-title">Export or import</ModalTitle>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={tileClass} onClick={handleExport}>
            <Download className="size-5 text-muted" />
            <span>Export</span>
          </button>
          <button type="button" className={tileClass} onClick={() => fileInputRef.current?.click()}>
            <Upload className="size-5 text-muted" />
            <span>Import</span>
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          hidden
        />

        {error && <ErrorText>{error}</ErrorText>}
        {/* Last in DOM order (visually top-right, absolute): first Tab must reach Export/Import, not Close. */}
        <ModalClose onClose={onClose} />
      </ModalCard>
    </ModalBackdrop>
  );
}

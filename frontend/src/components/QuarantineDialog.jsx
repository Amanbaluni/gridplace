import { useState } from "react";
import { useDialog } from "../hooks/useBackLayer.js";
import { downloadJson } from "../services/boardFile.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { DownloadIcon, UndoIcon, TrashIcon } from "./Icons.jsx";

const today = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

// Shown when the saved text can't be read. The raw text has already been copied to a quarantine key
// and the board key is untouched. Export keeps a copy, Restore tries the fixed text again, and
// Discard is the only action that deletes anything (ADR-14).
export default function QuarantineDialog({ quarantine, error, onRestore, onDiscard }) {
  const [isConfirming, setIsConfirming] = useState(false);
  // A damaged board is not closed by Esc or Back: the user has to choose one of the three actions.
  const dialogRef = useDialog(() => {});

  function download() {
    downloadJson(quarantine.raw, `gridplace-unreadable-${today()}.json`);
  }

  return (
    <>
      <div className="modal-backdrop">
        <div ref={dialogRef} tabIndex={-1} className="modal" role="alertdialog" aria-modal="true" aria-labelledby="quarantine-dialog-title" aria-describedby="quarantine-dialog-detail">
          <h2 className="modal-title" id="quarantine-dialog-title">Saved board needs attention</h2>
          <div className="modal-scroll">
          <p className="modal-note" id="quarantine-dialog-detail">
            The text gridplace saved in this browser can't be read. Nothing was overwritten. Export a copy, or
            restore it once the text has been fixed. Choose Export, Restore or Discard to continue
            (Esc won't dismiss this).
          </p>
          {quarantine.errors?.length > 0 && <p className="error" role="alert">{quarantine.errors[0].message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          </div>
          <div className="recovery-actions">
            <button className="btn primary" onClick={download}><DownloadIcon /><span>Export</span></button>
            <button className="btn" onClick={onRestore}><UndoIcon /><span>Restore</span></button>
            <button className="btn danger" onClick={() => setIsConfirming(true)}><TrashIcon /><span>Discard</span></button>
          </div>
        </div>
      </div>
      {isConfirming && (
        <ConfirmDialog
          danger
          title="Discard saved text?"
          detail="This permanently deletes the unreadable saved board. Export it first if you want to keep a copy."
          confirmLabel="Discard"
          onConfirm={() => { setIsConfirming(false); onDiscard(); }}
          onCancel={() => setIsConfirming(false)}
        />
      )}
    </>
  );
}

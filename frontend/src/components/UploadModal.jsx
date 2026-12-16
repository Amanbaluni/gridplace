import { useRef, useState } from "react";
import { useDialog } from "../hooks/useBackLayer.js";
import FileUpload from "./FileUpload.jsx";
import ArtPreview from "./ArtPreview.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { CloseIcon } from "./Icons.jsx";

// Adding arts, either picked as .wplace files or read from a backup (`imported`).
export default function UploadModal({ arts, imported, changesLayout, onClose, onSave }) {
  const [art, setArt] = useState(null);
  const [isAsking, setIsAsking] = useState(false);
  const answer = useRef(null);   // settles the upload that is waiting for the question

  const dialogRef = useDialog(onClose);

  // Resolves to false when the user backs out, so the list stays as it was.
  async function handleUpload(list) {
    if (changesLayout(list)) {
      setIsAsking(true);
      const proceed = await new Promise((resolve) => { answer.current = resolve; });
      setIsAsking(false);
      if (!proceed) return false;
    }
    await onSave(list);   // throws on failure; FileUpload shows the message
    onClose();
    return true;
  }

  return (
    <>
      <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={dialogRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-labelledby="upload-dialog-title">
          <div className="modal-top"><h2 className="modal-title" id="upload-dialog-title">{imported ? "Restore backup" : "Add art"}</h2></div>
          <FileUpload existing={arts} imported={imported} onPreview={setArt} onUpload={handleUpload} preview={<ArtPreview art={art} />} />
          {/* Last in DOM order (visually top-right, absolute): the first Tab must enter the task, not Close. */}
          <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
        </div>
      </div>
      {isAsking && (
        <ConfirmDialog
          title="Change free layout?"
          detail="Adding these arts will move or resize arts in your current free layout."
          confirmLabel="Add anyway"
          onConfirm={() => answer.current(true)}
          onCancel={() => answer.current(false)}
        />
      )}
    </>
  );
}

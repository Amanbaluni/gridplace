import { useState } from "react";
import { useDialog } from "../hooks/useBackLayer.js";
import FileUpload from "./FileUpload.jsx";
import ArtPreview from "./ArtPreview.jsx";
import { CloseIcon } from "./Icons.jsx";

// Adding arts, either picked as .wplace files or read from a backup (`imported`). Placed arts
// are locked in the free layout, so an add never asks "move your layout?" — FileUpload marks
// arts that have no fitting gap and locks Add until they are removed from the list.
export default function UploadModal({ arts, home, homeRatio, imported, onClose, onSave }) {
  const [art, setArt] = useState(null);

  const dialogRef = useDialog(onClose);

  async function handleUpload(list) {
    await onSave(list);   // throws on failure; FileUpload shows the message
    onClose();
    return true;
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-labelledby="upload-dialog-title">
        <div className="modal-top"><h2 className="modal-title" id="upload-dialog-title">{imported ? "Restore backup" : "Add art"}</h2></div>
        <FileUpload existing={arts} home={home} homeRatio={homeRatio} imported={imported} onPreview={setArt} onUpload={handleUpload} preview={<ArtPreview art={art} />} />
        {/* Last in DOM order (visually top-right, absolute): the first Tab must enter the task, not Close. */}
        <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </div>
    </div>
  );
}

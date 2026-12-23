import { useState } from "react";
import { useDialog } from "../hooks/useBackLayer.js";
import FileUpload from "./FileUpload.jsx";
import ArtPreview from "./ArtPreview.jsx";
import { ModalBackdrop, ModalCard, ModalClose, ModalTitle } from "./ui/modal.jsx";

// Adding arts, either picked as .wplace files or read from a backup (`imported`). Placed arts
// are locked in the free layout, so an add never asks "move your layout?" — FileUpload marks
// arts that have no fitting gap and locks Add until they are removed from the list.
export default function UploadModal({ arts, home, homeRatio, imported, onClose, onSave, initialFiles }) {
  const [art, setArt] = useState(null);

  const dialogRef = useDialog(onClose);

  async function handleUpload(list) {
    await onSave(list);   // throws on failure; FileUpload shows the message
    onClose();
    return true;
  }

  return (
    <ModalBackdrop onClose={onClose}>
      <ModalCard dialogRef={dialogRef} role="dialog" aria-modal="true" aria-labelledby="upload-dialog-title">
        <ModalTitle id="upload-dialog-title">{imported ? "Restore backup" : "Add art"}</ModalTitle>
        <FileUpload existing={arts} home={home} homeRatio={homeRatio} imported={imported} onPreview={setArt} onUpload={handleUpload} preview={<ArtPreview art={art} />} initialFiles={initialFiles} />
        {/* Last in DOM order (visually top-right, absolute): the first Tab must enter the task, not Close. */}
        <ModalClose onClose={onClose} />
      </ModalCard>
    </ModalBackdrop>
  );
}

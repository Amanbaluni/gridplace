import { useEffect, useState } from "react";
import FileUpload from "./FileUpload.jsx";
import ArtPreview from "./ArtPreview.jsx";
import { CloseIcon } from "./Icons.jsx";

export default function UploadModal({ arts, onClose, onSave }) {
  const [art, setArt] = useState(null);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleUpload(list) {
    await onSave(list);   // throws on failure; FileUpload shows the message
    onClose();
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Add art">
        <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
        <FileUpload existing={arts} onPreview={setArt} onUpload={handleUpload} />
        <ArtPreview art={art} />
      </div>
    </div>
  );
}

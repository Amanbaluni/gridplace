import { useDialog } from "../hooks/useBackLayer.js";
import { CheckIcon, CloseIcon, TrashIcon } from "./Icons.jsx";

// A yes / no question in the middle of the screen, in the same style as the undo card.
// Back, Esc, the close button and a press outside all mean "no".
export default function ConfirmDialog({ title, detail, danger = false, confirmLabel, onConfirm, onCancel }) {
  const dialogRef = useDialog(onCancel);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={dialogRef} tabIndex={-1} className={danger ? "confirm-card is-danger" : "confirm-card"} role="alertdialog" aria-modal="true" aria-label={title}>
        <strong>{title}</strong>
        <p>{detail}</p>
        <div className="confirm-actions">
          <button className="prompt-btn" aria-label="Cancel" title="Cancel" onClick={onCancel}><CloseIcon /></button>
          <button className="prompt-btn go" aria-label={confirmLabel} title={confirmLabel} onClick={onConfirm}>{danger ? <TrashIcon /> : <CheckIcon />}</button>
        </div>
      </div>
    </div>
  );
}

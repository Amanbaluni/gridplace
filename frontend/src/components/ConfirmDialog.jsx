import { useDialog } from "../hooks/useBackLayer.js";

// A yes / no question in the middle of the screen, in the same frame and the same button roles as the
// dialogs. Back, Esc, a press outside and Cancel all mean "no"; the question is the button's label.
export default function ConfirmDialog({ title, detail, danger = false, confirmLabel, onConfirm, onCancel }) {
  const dialogRef = useDialog(onCancel);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={dialogRef} tabIndex={-1} className={danger ? "confirm-card is-danger" : "confirm-card"} role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-detail">
        <strong id="confirm-dialog-title">{title}</strong>
        <p id="confirm-dialog-detail">{detail}</p>
        <div className="confirm-actions">
          <button className="btn quiet" onClick={onCancel}>Cancel</button>
          <button className={danger ? "btn danger" : "btn primary"} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

import { useDialog } from "../hooks/useBackLayer.js";
import { downloadJson } from "../services/boardFile.js";
import { CloseIcon, DownloadIcon } from "./Icons.jsx";

const today = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

// Arts that were in the saved board but can't be shown (too large, or over the board's limits) are
// listed once, with a one-off download of exactly those entries. The raw entries are already kept in
// their own storage key, and the board is not saved (so they stay in the saved board) until this
// list is dismissed: closing it is what allows the board to be written without them.
export default function ExcludedArtsDialog({ excluded, onClose }) {
  const dialogRef = useDialog(onClose);

  function download() {
    // A plain record, not a backup envelope: these entries were excluded for violating the board
    // caps, so wrapping them as a board file would promise a restore that can never import.
    const record = excluded.map((entry) => ({ ...entry.art, reason: entry.reason }));
    downloadJson(JSON.stringify(record, null, 2), `gridplace-excluded-${today()}.json`);
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-labelledby="excluded-dialog-title" aria-describedby="excluded-dialog-detail">
        <h2 className="modal-title" id="excluded-dialog-title">{excluded.length} art{excluded.length === 1 ? "" : "s"} not loaded</h2>
        <p className="modal-note" id="excluded-dialog-detail">
          These arts are in the saved board but can't be shown here. They were not deleted. The download is a
          record of exactly those entries (with why each was held) — it can't be re-imported as a board.
        </p>
        <ul className="excluded-list modal-scroll">
          {excluded.map((entry, i) => (
            <li key={`${entry.name}-${i}`}>
              <strong>{entry.name}</strong>
              <small>{entry.detail}</small>
            </li>
          ))}
        </ul>
        <div className="recovery-actions">
          <button className="btn primary" onClick={download}><DownloadIcon /><span>Download record</span></button>
          <button className="btn" onClick={onClose}><span>Dismiss and save board</span></button>
        </div>
        {/* Last in DOM order (visually top-right, absolute): first Tab must reach the actions, not Close. */}
        <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </div>
    </div>
  );
}

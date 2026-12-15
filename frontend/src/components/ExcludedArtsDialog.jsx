import { useDialog } from "../hooks/useBackLayer.js";
import { createBoardFile, downloadJson } from "../services/boardFile.js";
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
    const arts = excluded.map((entry) => entry.art);
    downloadJson(createBoardFile({ arts, layout: null, ratio: null }), `gridplace-excluded-${today()}.json`);
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label="Arts not loaded">
        <button className="icon-btn modal-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
        <h2 className="modal-title">{excluded.length} art{excluded.length === 1 ? "" : "s"} not loaded</h2>
        <p className="modal-note">
          These arts are in the saved board but can't be shown here. They were not deleted, and a copy can be
          downloaded as a JSON file.
        </p>
        <ul className="excluded-list">
          {excluded.map((entry, i) => (
            <li key={`${entry.name}-${i}`}>
              <strong>{entry.name}</strong>
              <small>{entry.detail}</small>
            </li>
          ))}
        </ul>
        <div className="recovery-actions">
          <button className="btn primary" onClick={download}><DownloadIcon /><span>Download list</span></button>
          <button className="btn" onClick={onClose}><span>Dismiss and save board</span></button>
        </div>
      </div>
    </div>
  );
}

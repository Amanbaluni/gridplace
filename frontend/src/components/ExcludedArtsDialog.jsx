import { Download } from "lucide-react";
import { useDialog } from "../hooks/useBackLayer.js";
import { downloadJson } from "../services/boardFile.js";
import { ModalBackdrop, ModalCard, ModalClose, ModalNote, ModalScroll, ModalTitle } from "./ui/modal.jsx";
import { Button } from "./ui/button.jsx";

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
    <ModalBackdrop onClose={onClose}>
      <ModalCard dialogRef={dialogRef} role="dialog" aria-modal="true" aria-labelledby="excluded-dialog-title" aria-describedby="excluded-dialog-detail">
        <ModalTitle id="excluded-dialog-title">{excluded.length} art{excluded.length === 1 ? "" : "s"} not loaded</ModalTitle>
        <ModalNote id="excluded-dialog-detail">
          These arts are in the saved board but can't be shown here. They were not deleted. The download is a
          record of exactly those entries (with why each was held) — it can't be re-imported as a board.
        </ModalNote>
        <ModalScroll>
          <ul data-testid="excluded-list" className="grid content-start border-t border-line">
            {excluded.map((entry, i) => (
              <li key={`${entry.name}-${i}`} data-testid="excluded-row" className="grid gap-0.5 border-b border-line/65 py-2">
                <strong className="truncate text-[13px] font-semibold">{entry.name}</strong>
                <small className="text-[11px] text-faint">{entry.detail}</small>
              </li>
            ))}
          </ul>
        </ModalScroll>
        <div data-testid="dialog-actions" className="mt-3.5 flex flex-wrap gap-2">
          <Button type="button" variant="default" onClick={download}>
            <Download data-icon="inline-start" />
            Download record
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>Dismiss and save board</Button>
        </div>
        {/* Last in DOM order (visually top-right, absolute): first Tab must reach the actions, not Close. */}
        <ModalClose onClose={onClose} />
      </ModalCard>
    </ModalBackdrop>
  );
}

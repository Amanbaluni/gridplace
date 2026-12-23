import { useState } from "react";
import { Download, Trash2, Undo2 } from "lucide-react";
import { useDialog } from "../hooks/useBackLayer.js";
import { downloadJson } from "../services/boardFile.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { ModalBackdrop, ModalCard, ModalNote, ModalScroll, ModalTitle, ErrorText } from "./ui/modal.jsx";
import { Button } from "./ui/button.jsx";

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
      <ModalBackdrop>
        <ModalCard dialogRef={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby="quarantine-dialog-title" aria-describedby="quarantine-dialog-detail">
          <ModalTitle id="quarantine-dialog-title">Saved board needs attention</ModalTitle>
          <ModalScroll>
            <ModalNote id="quarantine-dialog-detail" className="mb-0">
              The text gridplace saved in this browser can't be read. Nothing was overwritten. Export a copy, or
              restore it once the text has been fixed. Choose Export, Restore or Discard to continue
              (Esc won't dismiss this).
            </ModalNote>
            {quarantine.errors?.length > 0 && <ErrorText>{quarantine.errors[0].message}</ErrorText>}
            {error && <ErrorText>{error}</ErrorText>}
          </ModalScroll>
          <div className="mt-3.5 flex flex-wrap gap-2 [&>button]:flex-1 [&>button]:basis-28">
            <Button type="button" variant="default" onClick={download}>
              <Download data-icon="inline-start" />
              Export
            </Button>
            <Button type="button" variant="outline" onClick={onRestore}>
              <Undo2 data-icon="inline-start" />
              Restore
            </Button>
            <Button type="button" variant="destructive" onClick={() => setIsConfirming(true)}>
              <Trash2 data-icon="inline-start" />
              Discard
            </Button>
          </div>
        </ModalCard>
      </ModalBackdrop>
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

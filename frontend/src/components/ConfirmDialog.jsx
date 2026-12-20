import { useDialog } from "../hooks/useBackLayer.js";
import { ModalBackdrop } from "./ui/modal.jsx";
import { Button } from "./ui/button.jsx";
import { cn } from "../lib/utils.js";

// A yes / no question in the middle of the screen, in the same frame and the same button roles as the
// dialogs. Back, Esc, a press outside and Cancel all mean "no"; the question is the button's label.
export default function ConfirmDialog({ title, detail, danger = false, confirmLabel, onConfirm, onCancel }) {
  const dialogRef = useDialog(onCancel);
  return (
    <ModalBackdrop onClose={onCancel}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-detail"
        className={cn(
          "crt-sheet flex max-h-[min(90dvh,calc(100dvh-24px))] w-[min(100%,380px)] flex-col overflow-y-auto rounded-card border bg-surface p-4 text-ink shadow-panel outline-none focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-2",
          danger ? "border-danger/55" : "border-line",
        )}
      >
        <strong id="confirm-dialog-title" className={cn("text-[15px] leading-snug font-bold", danger && "text-danger-on-soft")}>{title}</strong>
        <p id="confirm-dialog-detail" className="mt-2 mb-4 text-[12px] leading-relaxed text-muted">{detail}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button type="button" variant={danger ? "destructive" : "default"} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

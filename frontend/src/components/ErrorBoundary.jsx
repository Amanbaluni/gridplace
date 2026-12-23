import { Component } from "react";
import { createBoardFile, downloadJson } from "../services/boardFile.js";
import { getPendingDocument, loadBoard, wipeSaved } from "../services/persistence.js";
import { errorLog, recordError } from "../utils/errorLog.js";
import { useDialog } from "../hooks/useBackLayer.js";
import { ModalBackdrop, ModalCard, ModalScroll, ModalTitle } from "./ui/modal.jsx";
import { Button } from "./ui/button.jsx";

// The crash card gets the standard modal focus behaviour (focus in, Tab trap, focus back):
// useDialog with a no-op close — an alertdialog must not be Esc-dismissable, but the user
// still needs to be able to reach its four recovery actions by keyboard.
function CrashCard({ hasPending, onBackup, onCopyDetails, onReset }) {
  const dialogRef = useDialog(() => {});
  return (
    <ModalBackdrop>
      <ModalCard dialogRef={dialogRef} tabIndex={-1} className="w-[min(100%,380px)]" role="alertdialog" aria-modal="true" aria-label="Something went wrong">
        <ModalTitle>Something went wrong</ModalTitle>
        <ModalScroll>
          <p className="m-0 text-[13px] leading-relaxed text-muted">
            The page hit an unexpected problem.
            {hasPending
              ? " Your latest changes never saved, so use Download backup below to keep them."
              : " Your board is saved in this browser, so reloading usually fixes it."}
          </p>
        </ModalScroll>
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <Button type="button" variant="default" onClick={() => window.location.reload()}>Reload</Button>
          <Button type="button" variant="outline" onClick={onBackup}>Download backup</Button>
          <Button type="button" variant="outline" onClick={onCopyDetails}>Copy error details</Button>
          <Button type="button" variant="destructive" onClick={onReset}>Erase board</Button>
        </div>
      </ModalCard>
    </ModalBackdrop>
  );
}

// The last line of defence: if drawing the page ever throws, show a way out instead of a blank
// screen. The saved board is left alone unless the user chooses to erase it, so a reload
// normally brings everything back; the backup button is for the case where it does not.
export default class ErrorBoundary extends Component {
  state = { failed: false, stack: "" };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    recordError(error, "render");
    console.error("The page crashed:", error, info.componentStack);
    this.setState({ stack: info.componentStack ?? "" });
  }

  // The backup must be the board the user saw, not whatever storage happens to hold: if a save
  // is pending (its write failed), that document — unsaved changes included — is the backup.
  backup = () => {
    const pendingDoc = getPendingDocument();
    downloadJson(createBoardFile(pendingDoc ?? loadBoard()), "gridplace-board-backup.json");
  };

  copyDetails = () => {
    const details = [`${errorLog()}${this.state.stack ? `\n\nComponent stack:${this.state.stack}` : ""}`].join("");
    try { navigator.clipboard?.writeText(details)?.catch(() => {}); } catch { /* clipboard unavailable */ }
  };

  reset = () => {
    if (!window.confirm("Erase the saved board? This can't be undone.")) return;
    wipeSaved();
    window.location.reload();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <CrashCard
        hasPending={!!getPendingDocument()}
        onBackup={this.backup}
        onCopyDetails={this.copyDetails}
        onReset={this.reset}
      />
    );
  }
}

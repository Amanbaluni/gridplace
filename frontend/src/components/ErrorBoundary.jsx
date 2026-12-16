import { Component } from "react";
import { createBoardFile, downloadJson } from "../services/boardFile.js";
import { getPendingDocument, loadBoard, wipeSaved } from "../services/persistence.js";
import { errorLog, recordError } from "../utils/errorLog.js";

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
    const hasPending = !!getPendingDocument();
    return (
      <div className="modal-backdrop">
        <div className="modal modal-small" role="alertdialog" aria-modal="true" aria-label="Something went wrong">
          <h2 className="modal-title">Something went wrong</h2>
          <div className="modal-scroll">
            <p>
              The page hit an unexpected problem.
              {hasPending
                ? " Your latest changes never saved, so use Download backup below to keep them."
                : " Your board is saved in this browser, so reloading usually fixes it."}
            </p>
          </div>
          <div className="data-actions">
            <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
            <button className="btn" onClick={this.backup}>Download backup</button>
            <button className="btn" onClick={this.copyDetails}>Copy error details</button>
            <button className="btn danger" onClick={this.reset}>Erase board</button>
          </div>
        </div>
      </div>
    );
  }
}

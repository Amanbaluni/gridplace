import { Component } from "react";
import { createBoardFile, downloadJson } from "../services/boardFile.js";
import { loadBoard, wipeSaved } from "../services/boardStorage.js";

// The last line of defence: if drawing the page ever throws, show a way out instead of a blank
// screen. The saved board is left alone unless the user chooses to erase it, so a reload
// normally brings everything back; the backup button is for the case where it does not.
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error("The page crashed:", error, info.componentStack);
  }

  backup = () => downloadJson(createBoardFile(loadBoard()), "gridplace-board-backup.json");

  reset = () => {
    if (!window.confirm("Erase the saved board? This can't be undone.")) return;
    wipeSaved();
    window.location.reload();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="modal-backdrop">
        <div className="modal modal-small" role="alertdialog" aria-modal="true" aria-label="Something went wrong">
          <h2 className="modal-title">Something went wrong</h2>
          <p>The page hit an unexpected problem. Your board is saved in this browser, so reloading usually fixes it.</p>
          <div className="data-actions">
            <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
            <button className="btn" onClick={this.backup}>Download backup</button>
            <button className="btn" onClick={this.reset}>Erase board</button>
          </div>
        </div>
      </div>
    );
  }
}

import Toast from "./Toast.jsx";
import UndoPrompt from "./UndoPrompt.jsx";
import NoticeBar from "./NoticeBar.jsx";
import StatusPlate from "./StatusPlate.jsx";

// The one place the app talks to you. Everything that used to float independently (a failed save, the
// expiry warning, the undo question, a passing toast, the name of the art you moved to) shares this
// slot, and only one of them is mounted at a time, in priority order:
//
//   1. a board that cannot be saved (persistent until resolved)
//   2. a board close to expiry (persistent until dismissed or exported)
//   3. the undo question (until answered, or until that change is no longer next)
//   4. a toast (about three seconds)
//   5. the art name you just moved to (about a second and a half)
//
// Every child is the same plate; the icon's colour is the only thing that says how serious it is. Each
// child carries its own role, so the live region is not duplicated: `alert` for what must be acted on,
// `status` for what can pass.
export default function StatusRail({
  save, expiry, prompt, toast, nameFlash,
  onExport, onRetry, onDismissExpiry, onConfirmPrompt, onClosePrompt,
}) {
  let content = null;

  if (save && !save.ok) {
    content = (
      <NoticeBar
        tone="danger"
        urgent
        actions={(
          <>
            {save.pending && <button className="btn" onClick={onRetry}>Retry</button>}
            <button className="btn primary" onClick={onExport}>Export</button>
          </>
        )}
      >
        {save.reason === "unavailable"
          ? "This browser won't let gridplace save your board. Export a backup to keep it."
          : "Not saved. This board won't survive a reload."}
      </NoticeBar>
    );
  } else if (expiry) {
    content = (
      <NoticeBar
        tone="warn"
        actions={(
          <>
            <button className="btn quiet" aria-label="Dismiss expiry warning" onClick={onDismissExpiry}>Dismiss</button>
            <button className="btn primary" onClick={onExport}>Export</button>
          </>
        )}
      >
        This board is cleared in {expiry.days} day{expiry.days === 1 ? "" : "s"} without a visit. Export a backup to keep it.
      </NoticeBar>
    );
  } else if (prompt) {
    content = <UndoPrompt notice={prompt} onConfirm={onConfirmPrompt} onClose={onClosePrompt} />;
  } else if (toast) {
    content = <Toast toast={toast} />;
  } else if (nameFlash) {
    // `n` changes with every flash, so saying the same name twice replays the entrance.
    content = <StatusPlate key={nameFlash.n} className="name-flash on" role="status" single>{nameFlash.text}</StatusPlate>;
  }

  return <div className="status-rail">{content}</div>;
}

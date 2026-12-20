import Toast from "./Toast.jsx";
import UndoPrompt from "./UndoPrompt.jsx";
import NoticeBar from "./NoticeBar.jsx";
import StatusPlate from "./StatusPlate.jsx";
import { Button } from "./ui/button.jsx";

// The one place the app talks to you. Everything that used to float independently (a failed save, the
// expiry warning, the undo question, a passing toast, the name of the art you moved to) shares this
// slot, and only one of them is shown at a time, in priority order:
//
//   1. a board that cannot be saved (persistent until resolved)
//   2. a board close to expiry (persistent until dismissed or exported)
//   3. the undo question (until answered, or until that change is no longer next)
//   4. a toast (about three seconds)
//   5. the art name you just moved to (about a second and a half)
//
// Every visible child is the same plate; the icon's colour is the only thing that says how serious
// it is. Announcements do NOT ride on the plates: a live region must exist before its content
// changes to announce reliably, and these plates mount/unmount with each message. Two always-mounted
// visually-hidden regions (assertive for the save failure, polite for everything else) carry the
// current message text instead; the plates are presentation for assistive tech.
export default function StatusRail({
  save, expiry, prompt, toast, nameFlash,
  onExport, onRetry, onDismissExpiry, onConfirmPrompt, onClosePrompt,
}) {
  const saveText = save && !save.ok
    ? (save.reason === "unavailable"
      ? "This browser won't let gridplace save your board. Export a backup to keep it."
      : "Not saved. This board won't survive a reload.")
    : "";
  const expiryText = expiry
    ? `This board is cleared in ${expiry.days} day${expiry.days === 1 ? "" : "s"} without a visit. Export a backup to keep it.`
    : "";

  let content = null;
  let statusText = "";

  if (save && !save.ok) {
    content = (
      <NoticeBar
        tone="danger"
        actions={(
          <>
            {save.pending && <Button type="button" variant="outline" size="sm" onClick={onRetry}>Retry</Button>}
            <Button type="button" variant="default" size="sm" onClick={onExport}>Export</Button>
          </>
        )}
      >
        {saveText}
      </NoticeBar>
    );
  } else if (expiry) {
    content = (
      <NoticeBar
        tone="warn"
        actions={(
          <>
            <Button type="button" variant="ghost" size="sm" aria-label="Dismiss expiry warning" onClick={onDismissExpiry}>Dismiss</Button>
            <Button type="button" variant="default" size="sm" onClick={onExport}>Export</Button>
          </>
        )}
      >
        {expiryText}
      </NoticeBar>
    );
    statusText = expiryText;
  } else if (prompt) {
    content = <UndoPrompt notice={prompt} onConfirm={onConfirmPrompt} onClose={onClosePrompt} />;
    statusText = `${prompt.title}. ${prompt.detail}${prompt.bold ? ` ${prompt.bold}` : ""}`;
  } else if (toast) {
    content = <Toast toast={toast} />;
    statusText = toast.text;
  } else if (nameFlash) {
    // `n` changes with every flash, so saying the same name twice replays the entrance.
    content = <StatusPlate key={nameFlash.n} className="name-flash w-auto max-w-full justify-self-center" role="presentation" single>{nameFlash.text}</StatusPlate>;
    statusText = nameFlash.text;
  }

  return (
    <div className="status-rail grid w-full max-w-[470px] grid-cols-[minmax(0,1fr)] justify-items-stretch">
      <div className="sr-only" role="alert">{saveText}</div>
      <div className="sr-only" role="status">{statusText}</div>
      {content}
    </div>
  );
}

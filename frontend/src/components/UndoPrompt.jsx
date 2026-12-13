import { useState } from "react";
import { ArrowIcon, CheckIcon, CloseIcon } from "./Icons.jsx";

// A card that slides in at the top right and asks before an undo. `notice` is
// { kind: "layout" | "restore", title, detail }, or null. It stays mounted, so it can slide out again
// still showing its last message.
export default function UndoPrompt({ notice, onConfirm, onClose }) {
    const [shown, setShown] = useState(notice);
    if (notice && (notice.title !== shown?.title || notice.detail !== shown?.detail || notice.bold !== shown?.bold)) setShown(notice);
    const isLayout = shown?.kind === "layout";
    const action = isLayout ? "Go to free layout" : "Restore art";

    return (
        <div className={`undo-prompt${notice ? " open" : ""}${isLayout ? " is-layout" : ""}`} role="alertdialog" aria-label={shown?.title} aria-hidden={!notice}>
            <div className="undo-prompt-text">
                <strong>{shown?.title}</strong>
                <span title={`${shown?.detail} ${shown?.bold}`}>{shown?.detail} <b>{shown?.bold}</b></span>
            </div>
            <button className="prompt-btn go" aria-label={action} title={action} onClick={onConfirm}>{isLayout ? <ArrowIcon /> : <CheckIcon />}</button>
            <button className="prompt-btn" aria-label="Close" title="Close" onClick={onClose}><CloseIcon /></button>
        </div>
    );
}
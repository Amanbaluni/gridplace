import { PlusIcon, WplaceIcon } from "../Icons.jsx";

// The board with nothing on it yet: the wordmark, one real button (the same action as the tray's
// Add), and — on the first run only — the three gestures that are not obvious from looking.
export default function EmptyState({ onAdd, hints }) {
  return (
    <div className="board-empty">
      <span className="wordmark"><WplaceIcon className="ic wordmark-globe" />Gridplace</span>
      <p><strong>Pin your first art</strong>Add a .wplace file or drop it here.</p>
      <button className="btn primary empty-add" aria-label="Add art" onClick={onAdd}><PlusIcon /><span>Add art</span></button>
      {hints && (
        <ul className="empty-hints" aria-label="Board gestures">
          <li>drag to arrange</li>
          <li>a corner to resize</li>
          <li><kbd>C</kbd> to compare</li>
        </ul>
      )}
    </div>
  );
}

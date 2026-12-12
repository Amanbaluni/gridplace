import { CloseIcon, LayersIcon, TrashIcon, UndoIcon } from "./Icons.jsx";

export default function MyArtsPanel({ open, arts, undoNote, onUndo, onSelect, onDelete, onClose }) {
  return (
    <aside className={open ? "panel open" : "panel"} aria-hidden={!open} aria-label="My arts">
      <div className="panel-head">
        <h2>Arts<span>{arts.length}</span></h2>
        <button className="icon-btn" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </div>
      {arts.length === 0 ? (
        <div className="panel-empty" aria-hidden="true"><LayersIcon /></div>
      ) : (
        <ul>
          {arts.map((a) => (
            <li key={a._id}>
              <button className="panel-name" title={a.name} onClick={() => onSelect(a._id)}>{a.name}</button>
              <button className="icon-btn danger" aria-label={`Delete ${a.name}`} onClick={() => onDelete(a)}><TrashIcon /></button>
            </li>
          ))}
        </ul>
      )}
      {undoNote && (
        <button className="panel-undo" onClick={onUndo}>
          <UndoIcon /><span>{undoNote}</span>
        </button>
      )}
    </aside>
  );
}

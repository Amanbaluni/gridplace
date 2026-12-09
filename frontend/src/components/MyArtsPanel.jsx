import { CloseIcon, TrashIcon } from "./Icons.jsx";

export default function MyArtsPanel({ open, arts, onSelect, onDelete, onClose }) {
  return (
    <aside className={open ? "panel open" : "panel"} aria-hidden={!open} aria-label="My arts">
      <div className="panel-head">
        <h2>My arts<span>{arts.length}</span></h2>
        <button className="icon-btn" aria-label="Close panel" onClick={onClose}><CloseIcon /></button>
      </div>
      {arts.length === 0 ? (
        <p className="panel-empty">Nothing here yet. Use “Add art” to pin your first one.</p>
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
    </aside>
  );
}

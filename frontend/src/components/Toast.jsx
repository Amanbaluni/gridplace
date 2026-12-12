// A short message at the top of the screen, with an optional button: { n, text, action?: { label, run } }.
// `n` changes with every message, so a new one replays the entrance.
export default function Toast({ toast, onClose }) {
  if (!toast) return null;
  const { n, text, action } = toast;
  return (
    <div className="toast" key={n} role="status">
      <span>{text}</span>
      {action && <button onClick={() => { action.run(); onClose(); }}>{action.label}</button>}
    </div>
  );
}
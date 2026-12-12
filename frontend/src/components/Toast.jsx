// A short message at the top of the screen, { n, text }.
// `n` changes with every message, so a new one replays the entrance.
export default function Toast({ toast }) {
  if (!toast) return null;
  const { n, text } = toast;
  return (
    <div className="toast" key={n} role="status">
      <span>{text}</span>
    </div>
  );
}
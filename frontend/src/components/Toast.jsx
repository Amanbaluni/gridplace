import StatusPlate from "./StatusPlate.jsx";

// A short message at the top of the screen, { n, text }.
// `n` changes with every message, so a new one replays the entrance.
export default function Toast({ toast }) {
  if (!toast) return null;
  return (
    <StatusPlate key={toast.n} className="toast" role="presentation" single swatch={toast.swatch}>
      {toast.text}
    </StatusPlate>
  );
}

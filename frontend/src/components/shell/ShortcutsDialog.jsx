import { useDialog } from "../../hooks/useBackLayer.js";
import { ModalBackdrop, ModalCard, ModalClose, ModalScroll, ModalTitle } from "../ui/modal.jsx";

// Keyboard shortcuts reference (plan §4.4.2): the visible counterpart of the
// README table + command palette. Keep rows in sync with BoardPage listeners.
const SECTIONS = [
  {
    title: "Board",
    rows: [
      ["Tab / Shift+Tab", "Move selection between arts"],
      ["← → ↑ ↓ or WASD", "Select nearest art in that direction"],
      ["Enter", "Zoom to selected art"],
      ["0", "Fit board to screen"],
      ["Esc", "Close newest layer, then cancel grab, then zoom out"],
      ["Double-click empty space", "Zoom back out to the whole board"],
    ],
  },
  {
    title: "Selected art (Free layout)",
    rows: [
      ["Space", "Grab / drop art for keyboard moving"],
      ["Arrows while grabbed", "Move art (Shift+arrows resizes)"],
      ["[ ]", "Choose resize corner"],
      ["Page Up / Page Down", "Bigger keyboard steps (×5)"],
    ],
  },
  {
    title: "Actions",
    rows: [
      ["Ctrl/Cmd+K", "Command palette"],
      ["N", "Add art"],
      ["L", "My arts list"],
      ["M / 1–3", "Next arrangement / pick Free, Grid, Collage"],
      ["T", "Tidy free layout"],
      ["C", "Compare recent changes"],
      ["F", "Expand board to window"],
      ["P", "Toggle board toolbar"],
      ["Ctrl/Cmd+Z", "Undo"],
      ["Alt+L", "Cycle light / dark / auto"],
      ["Alt+T", "Cycle palette"],
      ["?", "Open this list"],
    ],
  },
];

export default function ShortcutsDialog({ onClose }) {
  const dialogRef = useDialog(onClose);
  return (
    <ModalBackdrop onClose={onClose}>
      <ModalCard dialogRef={dialogRef} role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
        <ModalTitle id="shortcuts-title">Keyboard shortcuts</ModalTitle>
        <ModalScroll className="grid gap-4">
          {SECTIONS.map((s) => (
            <section key={s.title} aria-label={s.title}>
              <h3 className="mb-1.5 text-xs font-semibold text-muted">{s.title}</h3>
              <table className="w-full border-collapse text-[13px]">
                <tbody>
                  {s.rows.map(([keys, what]) => (
                    <tr key={keys}>
                      <td className="w-[42%] py-0.5 pr-3 align-top whitespace-nowrap"><kbd>{keys}</kbd></td>
                      <td className="py-0.5">{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </ModalScroll>
        <ModalClose onClose={onClose} />
      </ModalCard>
    </ModalBackdrop>
  );
}

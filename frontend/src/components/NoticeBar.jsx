import StatusPlate from "./StatusPlate.jsx";
import { AlertIcon } from "./Icons.jsx";

// A message that stays until it is dealt with (a deadline still days away, or a board that cannot be
// saved). `actions` are buttons, so the message can offer Export or Retry right where it is read.
// A lost board is an `alert`; a deadline that is still days away is only a `status`.
export default function NoticeBar({ tone = "warn", urgent = false, children, actions }) {
  return (
    <StatusPlate
      className={`notice-bar is-${tone}`}
      tone={tone}
      icon={<AlertIcon />}
      role={urgent ? "alert" : "status"}
      actions={actions}
      single
    >
      {children}
    </StatusPlate>
  );
}

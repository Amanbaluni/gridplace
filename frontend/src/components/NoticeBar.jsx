import { TriangleAlert } from "lucide-react";
import StatusPlate from "./StatusPlate.jsx";

// A message that stays until it is dealt with (a deadline still days away, or a board that cannot be
// saved). `actions` are buttons, so the message can offer Export or Retry right where it is read.
// Announcement lives in StatusRail's always-mounted live regions; this plate is presentation.
export default function NoticeBar({ tone = "warn", children, actions }) {
  return (
    <StatusPlate
      className="notice-bar"
      tone={tone}
      icon={<TriangleAlert className="size-4" />}
      role="presentation"
      actions={actions}
      single
    >
      {children}
    </StatusPlate>
  );
}

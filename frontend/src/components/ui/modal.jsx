import { useRef } from "react";
import { X } from "lucide-react";
import { Button } from "./button.jsx";
import { cn } from "../../lib/utils.js";

// Dialog chrome (plan §6.2/§6.4): registry dialog *styling* on the existing
// useDialog shell — backdrop self-press closes (prototype guard: the press
// must start *and* end on the backdrop itself, so a drag that starts inside
// the card and releases outside never dismisses), card takes focus
// (tabIndex -1 via the caller's ref), header/footer pinned, only
// .modal-scroll scrolls. On phones the card becomes a bottom sheet (CSS in
// shell.css: .sheet-grip + sheet entrance). Hex-free: colours are semantic
// tokens; the scrim is a color-mix of --bg.

export function ModalBackdrop({ onClose, className, children }) {
  const downOnBackdrop = useRef(false);
  return (
    <div
      className={cn(
        "modal-backdrop backdrop-in fixed inset-0 z-[100] grid place-items-center bg-[color-mix(in_srgb,var(--bg)_72%,transparent)] backdrop-blur-[6px] backdrop-saturate-150 pt-[calc(12px+env(safe-area-inset-top))] pr-[max(12px,env(safe-area-inset-right))] pb-[calc(12px+env(safe-area-inset-bottom)+var(--kb-inset,0px))] pl-[max(12px,env(safe-area-inset-left))]",
        className,
      )}
      onPointerDown={onClose ? (e) => { downOnBackdrop.current = e.target === e.currentTarget; } : undefined}
      onClick={onClose ? (e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) onClose();
        downOnBackdrop.current = false;
      } : undefined}
    >
      {children}
    </div>
  );
}

export function ModalCard({ dialogRef, className, children, ...props }) {
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className={cn(
        "crt-sheet modal-card-in relative flex max-h-[min(88dvh,760px)] w-[min(100%,560px)] flex-col overflow-hidden rounded-sheet border border-line bg-surface p-5 text-ink shadow-panel outline-2 outline-transparent focus:outline-focus focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-2",
        className,
      )}
      {...props}
    >
      <div className="sheet-grip" aria-hidden="true" />
      {children}
    </div>
  );
}

export function ModalTitle({ id, className, children }) {
  return (
    <h2 id={id} className={cn("modal-title mb-4 pr-9 text-[18px] leading-[1.2] font-[650] tracking-[-0.018em] text-wrap-balance", className)}>
      {children}
    </h2>
  );
}

export function ModalNote({ id, className, children }) {
  return (
    <p id={id} className={cn("mb-3 text-[12px] leading-relaxed text-muted", className)}>
      {children}
    </p>
  );
}

export function ModalScroll({ className, children }) {
  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto pb-0.5 [scrollbar-gutter:stable]", className)}>
      {children}
    </div>
  );
}

export function ModalClose({ onClose, label = "Close" }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="absolute top-2.5 right-2.5 size-11 sm:size-9"
      aria-label={label}
      onClick={onClose}
    >
      <X className="size-4" />
    </Button>
  );
}

export function ErrorText({ className, children }) {
  return (
    <p role="alert" className={cn("mt-3 rounded-ctl border border-danger/45 bg-danger-soft px-2.5 py-2 text-[12px] text-danger-on-soft", className)}>
      {children}
    </p>
  );
}

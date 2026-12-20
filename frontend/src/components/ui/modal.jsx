import { X } from "lucide-react";
import { Button } from "./button.jsx";
import { cn } from "../../lib/utils.js";

// Dialog chrome (plan §6.2/§6.4): registry dialog *styling* on the existing
// useDialog shell — backdrop self-press closes, card takes focus (tabIndex -1
// via the caller's ref), header/footer pinned, only .modal-scroll scrolls.
// Hex-free: colours are semantic tokens; the scrim is a color-mix of --bg.

export function ModalBackdrop({ onClose, className, children }) {
  return (
    <div
      className={cn(
        "modal-backdrop fixed inset-0 z-[100] grid place-items-center bg-[color-mix(in_srgb,var(--bg)_78%,transparent)] pt-[calc(12px+env(safe-area-inset-top))] pr-[max(12px,env(safe-area-inset-right))] pb-[calc(12px+env(safe-area-inset-bottom)+var(--kb-inset,0px))] pl-[max(12px,env(safe-area-inset-left))]",
        className,
      )}
      onPointerDown={onClose ? (e) => e.target === e.currentTarget && onClose() : undefined}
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
        "crt-sheet relative flex max-h-[min(90dvh,calc(100dvh-24px))] w-[min(100%,460px)] flex-col overflow-hidden rounded-card border border-line bg-surface p-4 text-ink shadow-panel outline-2 outline-transparent focus:outline-focus focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-2",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function ModalTitle({ id, className, children }) {
  return (
    <h2 id={id} className={cn("modal-title mb-3 border-b border-line pr-9 pb-2.5 text-sm leading-snug font-bold", className)}>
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

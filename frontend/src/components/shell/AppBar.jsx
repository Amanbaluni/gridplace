import { Command, Diff, FolderOpen, Keyboard, Layers, Plus, Undo2 } from "lucide-react";
import WplaceLogo from "../WplaceLogo.jsx";
import { Button } from "../ui/button.jsx";
import AppearanceMenu from "./AppearanceMenu.jsx";
import { cn } from "../../lib/utils.js";

// Top app bar (plan §4.1/§4.4): wordmark + board summary left, the single
// status slot centre (StatusRail logic, new presentation), primary actions
// right. Every action carries its shortcut in title + aria-keyshortcuts.
export default function AppBar({
  artsCount, isPanelOpen, artsBtnRef, comparing, undoStep, undoHidden,
  modeSetting, onModeChange, onAdd, onToggleArts, onFiles, onUndo, onCompare,
  onOpenPalette, onOpenShortcuts, onToolsClick, statusSlot,
}) {
  const undoAria = undoStep ? `Undo ${undoStep.label}${undoHidden ? " (free layout)" : ""}` : "Undo";
  return (
    <header
      className="crt-sheet fixed inset-x-0 top-0 z-40 border-b border-line bg-surface text-ink shadow-sm"
      onClick={onToolsClick}
    >
      <div className="flex h-14 items-center gap-1.5 px-3 pt-[env(safe-area-inset-top)] sm:gap-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <WplaceLogo className="size-7 shrink-0" />
          <span className="hidden font-display text-[13px] leading-none whitespace-nowrap text-ink min-[480px]:inline">Gridplace</span>
          <span className="hidden rounded-chip bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-muted tabular-nums md:inline" aria-label={`${artsCount} arts on board`}>
            {artsCount}
          </span>
        </div>

        <div className="absolute inset-x-3 top-full mt-2 flex justify-center md:static md:mx-auto md:mt-0 md:w-full md:max-w-[470px] md:flex-1">
          {statusSlot}
        </div>

        <nav className="ml-auto flex items-center gap-1.5 sm:gap-2" aria-label="Board actions">
          <Button type="button" variant="default" size="lg" data-testid="add-btn" onClick={onAdd} aria-label="Add art" aria-keyshortcuts="n" title="Add art · N">
            <Plus data-icon="inline-start" />
            <span className="hidden sm:inline">Add art</span>
          </Button>
          <Button
            ref={artsBtnRef}
            type="button" variant="ghost" size="lg" data-testid="arts-btn"
            aria-expanded={isPanelOpen} aria-keyshortcuts="l" title="My arts · L"
            aria-label={`My arts, ${artsCount} ${artsCount === 1 ? "art" : "arts"}`}
            onClick={onToggleArts}
          >
            <Layers data-icon="inline-start" />
            <span className="hidden lg:inline">My arts</span>
            {artsCount > 0 && (
              <span className="inline-flex min-w-5 items-center justify-center rounded-pill bg-accent px-1 text-[11px] font-bold text-accent-ink tabular-nums" aria-hidden="true">
                {artsCount}
              </span>
            )}
          </Button>
          <Button type="button" variant="ghost" size="lg" className="hidden md:inline-flex" data-testid="files-btn" onClick={onFiles} aria-label="Export or import board" title="Files · export or import">
            <FolderOpen data-icon="inline-start" />
            <span className="hidden lg:inline">Files</span>
          </Button>
          <Button
            type="button" variant="ghost" size="lg" className="hidden md:inline-flex" data-testid="undo-btn"
            aria-label={undoAria} aria-keyshortcuts="Control+Z" title="Undo · Ctrl+Z" disabled={!undoStep} onClick={onUndo}
          >
            <Undo2 data-icon="inline-start" />
            <span className="hidden lg:inline">Undo</span>
            {undoHidden && <span className="size-1.5 rounded-full bg-accent-hi" aria-hidden="true" />}
          </Button>
          <Button
            type="button" variant="ghost" size="lg" data-testid="compare-btn"
            aria-pressed={comparing} aria-keyshortcuts="c" title="Compare recent changes · C"
            aria-label="Compare recent changes"
            className={cn(comparing && "bg-changed-soft text-changed-on-soft hover:bg-changed-soft hover:text-changed-on-soft")}
            onClick={onCompare}
          >
            <Diff data-icon="inline-start" />
            <span className="hidden lg:inline">Compare</span>
          </Button>
          <Button type="button" variant="ghost" size="icon-lg" onClick={onOpenPalette} aria-label="Open command palette" aria-keyshortcuts="Control+K" title="Commands · Ctrl+K">
            <Command />
          </Button>
          <Button type="button" variant="ghost" size="icon-lg" className="hidden sm:inline-flex" onClick={onOpenShortcuts} aria-label="Keyboard shortcuts" aria-keyshortcuts="?" title="Keyboard shortcuts · ?">
            <Keyboard />
          </Button>
          <AppearanceMenu modeSetting={modeSetting} onModeChange={onModeChange} />
        </nav>
      </div>
    </header>
  );
}

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BarChart3, Diff, FolderOpen, Layers, Search, Sun, X } from "lucide-react";
import WplaceLogo from "../WplaceLogo.jsx";
import ActivityList from "../ActivityList.jsx";
import AppearanceCard from "./AppearanceCard.jsx";
import { cn } from "../../lib/utils.js";

// Desktop sidebar (prototype): brand, search, workspace nav, activity
// timeline, storage. Collapses to a 64px rail at <=1180px and becomes a
// slide-in drawer at <=920px (`.drawer-open`, driven by BoardPage).
// Appearance opens a popover card anchored to its nav item; the item stays
// highlighted while the card is open.
export default function Sidebar({
  artsCount, comparing, changedCount, isPanelOpen, drawerOpen,
  activityEntries, freshId, onActivityJump,
  storage,
  modeSetting, theme, palette, onModeChange, onThemeChange, onPaletteChange,
  onSearch, onToggleArts, onToggleCompare, onFiles, onStats, onBrandHome, onCloseDrawer, onToolsClick, artsBtnRef,
}) {
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const appearanceBtnRef = useRef(null);
  // Esc/close button return focus to the trigger; an outside press does not
  // (the user clicked somewhere else on purpose).
  const closeAppearance = (restoreFocus = true) => {
    setAppearanceOpen(false);
    if (restoreFocus) appearanceBtnRef.current?.focus({ preventScroll: true });
  };
  // Any other nav action dismisses the card first.
  const withAppearanceClosed = (fn) => (e) => {
    setAppearanceOpen(false);
    fn?.(e);
  };

  return (
    <aside className={cn("shell-sidebar", drawerOpen && "drawer-open")} id="sidebar" aria-label="Sidebar" onClick={onToolsClick}>
      <div className="side-inner">
        <button type="button" className="side-close icon-btn sm" id="sideClose" aria-label="Close navigation panel" onClick={onCloseDrawer}>
          <X className="size-4" />
        </button>
        <a
          className="brand-row"
          href="#"
          id="brandHome"
          aria-label="Gridplace home"
          onClick={(e) => { e.preventDefault(); setAppearanceOpen(false); onBrandHome?.(); }}
        >
          <span className="brand-logo" aria-hidden="true">
            <WplaceLogo className="block h-full w-full object-cover" />
          </span>
          <span className="brand-name">Gridplace</span>
        </a>

        <button
          type="button"
          className="side-search"
          id="searchBtn"
          aria-label="Search arts, colours and commands"
          title="Search · Ctrl+K"
          onClick={withAppearanceClosed(onSearch)}
        >
          <Search className="size-4 shrink-0" />
          <span className="search-label">Search arts, colours, commands</span>
          <kbd>Ctrl K</kbd>
        </button>

        <nav className="shell-nav" aria-label="Workspace">
          <button
            type="button"
            ref={artsBtnRef}
            className="nav-item"
            id="navArts"
            data-testid="arts-btn"
            title="My arts"
            aria-expanded={isPanelOpen}
            aria-keyshortcuts="l"
            aria-label={`My arts, ${artsCount} ${artsCount === 1 ? "art" : "arts"}`}
            onClick={withAppearanceClosed(onToggleArts)}
          >
            <Layers className="ic" /><span className="nav-text">My arts</span>
            <span className="nav-count" id="navArtsCount">{artsCount}</span>
          </button>
          <button
            type="button"
            className="nav-item"
            id="navCompare"
            data-testid="compare-btn"
            title="Changed (C)"
            aria-pressed={comparing}
            aria-keyshortcuts="c"
            aria-label="Compare recent changes"
            onClick={withAppearanceClosed(onToggleCompare)}
          >
            <Diff className="ic" /><span className="nav-text">Changed</span>
            {changedCount > 0 && <span className="nav-count" id="navChangedCount">{changedCount}</span>}
          </button>
          <button
            type="button"
            className="nav-item nav-stats"
            id="navStats"
            title="Statistics"
            aria-label="Statistics"
            onClick={withAppearanceClosed(onStats)}
          >
            <BarChart3 className="ic" /><span className="nav-text">Statistics</span>
          </button>
          <button
            type="button"
            ref={appearanceBtnRef}
            className={cn("nav-item", appearanceOpen && "active")}
            id="navAppearance"
            data-testid="appearance-btn"
            title="Appearance"
            aria-expanded={appearanceOpen}
            aria-controls="appearanceCard"
            onClick={() => setAppearanceOpen((v) => !v)}
          >
            <Sun className="ic" /><span className="nav-text">Appearance</span>
          </button>
          <button
            type="button"
            className="nav-item"
            id="navFiles"
            data-testid="files-btn"
            title="Restore/backup"
            aria-label="Export or import board"
            onClick={withAppearanceClosed(onFiles)}
          >
            <FolderOpen className="ic" /><span className="nav-text">Restore/backup</span>
          </button>
        </nav>

        <div className="side-card activity-card" aria-label="Activity">
          <div className="side-card-head">
            <span className="side-label">Activity</span>
            <span className="side-meta live-meta"><i />Today</span>
          </div>
          <ActivityList entries={activityEntries} freshId={freshId} onJump={onActivityJump} />
        </div>

        <div className="side-spacer" aria-hidden="true" />

        <div className="side-card">
          <div className="side-card-head">
            <span className="side-label">Storage</span>
            <span className="side-value mono" id="sideMem">{storage.usedText} / {storage.capText}</span>
          </div>
          <div
            className="side-bar"
            data-tone={storage.tone}
            role="progressbar"
            aria-label="Storage used"
            aria-valuemin={0}
            aria-valuemax={storage.limitBytes}
            aria-valuenow={storage.usedBytes}
            ref={(el) => { el?.firstElementChild?.style.setProperty("transform", `scaleX(${storage.pct / 100})`); }}
          >
            <span />
          </div>
          <div className="side-storage-note">
            <span className={cn("dot", storage.tone)} id="storageDot" />
            <span id="storageNote">{storage.note}</span>
          </div>
        </div>
      </div>

      {createPortal(
        <AppearanceCard
          open={appearanceOpen}
          onClose={() => closeAppearance(true)}
          onCloseQuiet={() => closeAppearance(false)}
          anchorRef={appearanceBtnRef}
          modeSetting={modeSetting}
          onModeChange={onModeChange}
          theme={theme}
          onThemeChange={onThemeChange}
          palette={palette}
          onPaletteChange={onPaletteChange}
        />,
        document.body,
      )}
    </aside>
  );
}

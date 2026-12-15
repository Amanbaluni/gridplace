// One icon family: 24-unit grid, 1.75px strokes, round caps and joins, no filled glyph. Size comes from
// CSS — `.ic` (19px, the default) or `.ic-lg` (28px) — so a surface never passes a number and the whole
// app cannot drift into six icon sizes. Strokes sit on a 24 grid so optical weight matches the type.
const base = {
  className: "ic", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
};

export const PlusIcon = () => <svg {...base}><path d="M12 5v14M5 12h14" /></svg>;

// My arts: two sheets, one behind the other
export const LayersIcon = () => <svg {...base}><rect x="5" y="8" width="11" height="12" rx="1.5" /><path d="M8 5h9.5a1.5 1.5 0 0 1 1.5 1.5V17" /></svg>;

// Compare: the art and the copy it is compared with, plus the change mark
export const DiffIcon = () => <svg {...base}><rect x="4.5" y="7.5" width="12" height="12" rx="1.5" /><path d="M8.5 7.5V5a1.5 1.5 0 0 1 1.5-1.5h8.5A1.5 1.5 0 0 1 20 5v8.5a1.5 1.5 0 0 1-1.5 1.5H16" /><path d="M8 12h4M10 10v4" /></svg>;

// Files: the folder a board goes out of or comes into
export const FolderIcon = () => <svg {...base}><path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h3.8a1.5 1.5 0 0 1 1.06.44L11.4 8h7.6a1.5 1.5 0 0 1 1.5 1.5V18a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18z" /></svg>;

// Import / export: a tray with an arrow leaving or arriving it
export const TrashIcon = () => <svg {...base}><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6.5 7 7.4 19a1 1 0 0 0 1 1h7.2a1 1 0 0 0 1-1L17.5 7" /><path d="M9 7V4.5h6V7" /></svg>;
export const CloseIcon = () => <svg {...base}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg>;
export const UploadIcon = () => <svg {...base}><path d="M12 16V4M12 4 7.5 8.5M12 4l4.5 4.5" /><path d="M4 16v3.5h16V16" /></svg>;
export const DownloadIcon = () => <svg {...base}><path d="M12 4v12M12 16l-4.5-4.5M12 16l4.5-4.5" /><path d="M4 20h16" /></svg>;
export const UndoIcon = () => <svg {...base}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>;

// Tidy: pull the edges in around a tight centre
export const TidyIcon = () => <svg {...base}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><rect x="9.5" y="9.5" width="5" height="5" rx="1" /></svg>;
// Fit: the same corners pushed out to the screen, for a saved layout that no longer fills it
export const FitIcon = () => <svg {...base}><path d="M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5" /><rect x="9.5" y="9.5" width="5" height="5" rx="1" /></svg>;
// Sort order: one glyph per order, so the cycling button shows which order is on without a label.
// A-Z: the two ends of the alphabet
export const SortNameIcon = () => <svg {...base}><path d="M4.5 16 7.3 8l2.8 8" /><path d="M5.5 13.5h3.6" /><path d="M14.5 8h5l-5 8h5" /></svg>;
// Newest: a clock
export const SortNewestIcon = () => <svg {...base}><circle cx="12" cy="12" r="7.5" /><path d="M12 8.5V12l2.8 1.7" /></svg>;
// Largest: a big square beside a small one
export const SortSizeIcon = () => <svg {...base}><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /><rect x="14.5" y="14.5" width="6" height="6" rx="1.5" /></svg>;

export const GridIcon = () => <svg {...base}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>;
export const SortedIcon = () => <svg {...base}><rect x="8" y="3" width="8" height="4.5" rx="1.5" /><rect x="5" y="9.75" width="14" height="4.5" rx="1.5" /><rect x="2.5" y="16.5" width="19" height="4.5" rx="1.5" /></svg>;
export const CollageIcon = () => <svg {...base}><rect x="2.5" y="2.5" width="10" height="9" rx="1.5" /><rect x="14" y="2.5" width="7.5" height="13" rx="1.5" /><rect x="2.5" y="13" width="6" height="8.5" rx="1.5" /><rect x="10" y="13" width="2.5" height="8.5" rx="1" /><rect x="14" y="17" width="7.5" height="4.5" rx="1.5" /></svg>;
export const FreeIcon = () => <svg {...base}><rect x="3" y="4" width="8" height="6" rx="1.5" /><rect x="13" y="3" width="8" height="9" rx="1.5" /><rect x="5" y="12" width="7" height="9" rx="1.5" /><rect x="14" y="14" width="6" height="7" rx="1.5" /></svg>;

export const ArrowIcon = () => <svg {...base}><path d="M4 12h15M13 6l6 6-6 6" /></svg>;
// A message that has to be dealt with: the mark, not a triangle
export const AlertIcon = () => <svg {...base}><path d="M12 4.5v9" /><path d="M12 17.5v2" /></svg>;
// The grab bar on the dock handle and on a phone sheet
export const GripIcon = () => <svg {...base}><path d="M4 9h16M4 15h16" /></svg>;

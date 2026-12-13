const base = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "square", strokeLinejoin: "miter", "aria-hidden": true };

export const PlusIcon = ({ size = 20 }) => <svg {...base} width={size} height={size} strokeWidth={2.2}><path d="M12 5v14M5 12h14" /></svg>;
export const LayersIcon = () => <svg {...base}><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 13 9 5 9-5" /></svg>;
export const DiffIcon = () => <svg {...base}><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M8.5 12h7M12 8.5v7" /></svg>;
export const SwapIcon = () => <svg {...base}><path d="M7 4v13M7 4 3.5 7.5M7 4l3.5 3.5M17 20V7M17 20l-3.5-3.5M17 20l3.5-3.5" /></svg>;
export const TrashIcon = () => <svg {...base}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
export const CloseIcon = () => <svg {...base}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const UploadIcon = ({ size = 28 }) => <svg {...base} width={size} height={size}><path d="M12 16V4M12 4 7 9M12 4l5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>;
export const DownloadIcon = () => <svg {...base}><path d="M12 4v12M12 16l-5-5M12 16l5-5M4 20h16" /></svg>;
export const UndoIcon = () => <svg {...base}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>;
export const TidyIcon = () => <svg {...base}><path d="M4 4v5h5M20 4v5h-5M4 20v-5h5M20 20v-5h-5" /><rect x="9" y="9" width="6" height="6" rx="1.2" /></svg>;

export const GridIcon = () => <svg {...base}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>;
export const SortedIcon = () => <svg {...base}><rect x="7" y="3.5" width="10" height="5" rx="1.2" /><rect x="4.5" y="10" width="15" height="4.5" rx="1.2" /><rect x="2.5" y="16" width="19" height="4.5" rx="1.2" /></svg>;
export const CollageIcon = () => <svg {...base}><rect x="3" y="3" width="10" height="8" rx="1.5" /><rect x="14.5" y="3" width="6.5" height="12" rx="1.5" /><rect x="3" y="12.5" width="5.5" height="8.5" rx="1.5" /><rect x="10" y="12.5" width="3" height="8.5" rx="1" /><rect x="14.5" y="16.5" width="6.5" height="4.5" rx="1.5" /></svg>;
export const FreeIcon = () => <svg {...base}><path d="M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" /></svg>;
export const ArrowIcon = () => <svg {...base} strokeWidth={2.6}><path d="M4 12h15M13 6l6 6-6 6" /></svg>;
export const CheckIcon = () => <svg {...base} strokeWidth={2.8}><path d="m4 12.5 5 5L20 6.5" /></svg>;

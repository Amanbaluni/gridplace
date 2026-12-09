const base = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };

export const PlusIcon = () => <svg {...base}><path d="M12 5v14M5 12h14" /></svg>;
export const LayersIcon = () => <svg {...base}><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 13 9 5 9-5" /></svg>;
export const DiffIcon = () => <svg {...base}><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M8 12h8M12 8v8" /></svg>;
export const SwapIcon = () => <svg {...base}><path d="M7 4v13M7 4 3.5 7.5M7 4l3.5 3.5M17 20V7M17 20l-3.5-3.5M17 20l3.5-3.5" /></svg>;
export const TrashIcon = () => <svg {...base}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
export const CloseIcon = () => <svg {...base}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const UploadIcon = ({ size = 32 }) => <svg {...base} width={size} height={size}><path d="M12 16V4M12 4 7 9M12 4l5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>;
export const DownloadIcon = () => <svg {...base}><path d="M12 4v12M12 16l-5-5M12 16l5-5M4 20h16" /></svg>;

// Themed icons: five glyph sets (src/components/icons/glyphs.js) behind the existing
// named-export API. The active set follows the theme store, so a theme switch re-renders
// every glyph in place. Size comes from CSS only — `.ic` (19px, the default) or `.ic-lg`
// (28px) — never a prop number, as before. Paint split nodes (cls) are resolved in
// themes.css; unclassed nodes inherit the <svg> fill/stroke from the set's render props.
import { GLYPH_SETS } from "./icons/glyphs.js";
import wplaceGlobe from "./icons/wplace-globe.png";
import { useActiveTheme } from "../hooks/useTheme.js";

function renderNode(node, i) {
  const common = { key: i, className: node.cls, opacity: node.op };
  if (node.tag === "path") {
    return (
      <path {...common} d={node.d} strokeWidth={node.sw} strokeDasharray={node.dash}
        fillRule={node.evenodd ? "evenodd" : undefined} />
    );
  }
  if (node.tag === "rect") {
    return <rect {...common} x={node.x} y={node.y} width={node.width} height={node.height} rx={node.rx} />;
  }
  return <circle {...common} cx={node.cx} cy={node.cy} r={node.r} />;
}

function ThemedIcon({ name, className = "ic" }) {
  const theme = useActiveTheme();
  const set = GLYPH_SETS[theme] ?? GLYPH_SETS.atelier;
  const render = set.render;
  return (
    <svg className={className} viewBox={render.viewBox} fill={render.fill} stroke={render.stroke}
      strokeWidth={render.strokeWidth} strokeLinecap={render.linecap} strokeLinejoin={render.linejoin}
      aria-hidden="true">
      {(set.glyphs[name] ?? []).map(renderNode)}
    </svg>
  );
}

// The named exports below are the whole icon API (all current usages pass no props;
// className is accepted for compatibility). ThemedIcon itself stays module-private.
export function PlusIcon({ className = "ic" } = {}) { return <ThemedIcon name="plus" className={className} />; }
export function LayersIcon({ className = "ic" } = {}) { return <ThemedIcon name="layers" className={className} />; }
export function DiffIcon({ className = "ic" } = {}) { return <ThemedIcon name="diff" className={className} />; }
export function FolderIcon({ className = "ic" } = {}) { return <ThemedIcon name="folder" className={className} />; }
export function TrashIcon({ className = "ic" } = {}) { return <ThemedIcon name="trash" className={className} />; }
export function CloseIcon({ className = "ic" } = {}) { return <ThemedIcon name="close" className={className} />; }
export function UploadIcon({ className = "ic" } = {}) { return <ThemedIcon name="upload" className={className} />; }
export function DownloadIcon({ className = "ic" } = {}) { return <ThemedIcon name="download" className={className} />; }
export function UndoIcon({ className = "ic" } = {}) { return <ThemedIcon name="undo" className={className} />; }
export function RefreshIcon({ className = "ic" } = {}) { return <ThemedIcon name="refresh" className={className} />; }
// The original wplace globe logo (downscaled from wplace.live/img/logo-512x512.png),
// identical in every theme by design — the one deliberate exception to per-theme glyphs.
export function WplaceIcon({ className = "ic" } = {}) {
  return <img className={className} src={wplaceGlobe} alt="" aria-hidden="true" draggable={false} />;
}
export function TidyIcon({ className = "ic" } = {}) { return <ThemedIcon name="tidy" className={className} />; }
export function FitIcon({ className = "ic" } = {}) { return <ThemedIcon name="fit" className={className} />; }
export function SortNameIcon({ className = "ic" } = {}) { return <ThemedIcon name="sortName" className={className} />; }
export function SortNewestIcon({ className = "ic" } = {}) { return <ThemedIcon name="sortNewest" className={className} />; }
export function SortSizeIcon({ className = "ic" } = {}) { return <ThemedIcon name="sortSize" className={className} />; }
export function GridIcon({ className = "ic" } = {}) { return <ThemedIcon name="grid" className={className} />; }
export function SortedIcon({ className = "ic" } = {}) { return <ThemedIcon name="sorted" className={className} />; }
export function CollageIcon({ className = "ic" } = {}) { return <ThemedIcon name="collage" className={className} />; }
export function FreeIcon({ className = "ic" } = {}) { return <ThemedIcon name="free" className={className} />; }
export function ArrowIcon({ className = "ic" } = {}) { return <ThemedIcon name="arrow" className={className} />; }
export function AlertIcon({ className = "ic" } = {}) { return <ThemedIcon name="alert" className={className} />; }
export function GripIcon({ className = "ic" } = {}) { return <ThemedIcon name="grip" className={className} />; }
export function CheckIcon({ className = "ic" } = {}) { return <ThemedIcon name="check" className={className} />; }
export function SeedIcon({ className = "ic" } = {}) { return <ThemedIcon name="seed" className={className} />; }
export function ModeAutoIcon({ className = "ic" } = {}) { return <ThemedIcon name="modeAuto" className={className} />; }
export function ModeLightIcon({ className = "ic" } = {}) { return <ThemedIcon name="modeLight" className={className} />; }
export function ModeDarkIcon({ className = "ic" } = {}) { return <ThemedIcon name="modeDark" className={className} />; }

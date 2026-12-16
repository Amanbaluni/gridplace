import { formatMemory } from "../board/model/memory.js";
import { useActiveTheme } from "../hooks/useTheme.js";

// The whole-app memory meter: numbers in words (so colour is never the only cue) plus a bar whose
// treatment is per-theme. Pixel renders ten block cells filled by proportion instead of a
// <progress>; every other theme keeps the real <progress> with its tone class. `memory` is a
// boardMemory()/projectMemory() result; `label` overrides the title ("Memory after import").
export default function MemoryMeter({ memory, label = "App memory" }) {
  const theme = useActiveTheme();
  const usedText = `${formatMemory(memory.usedBytes)} of ${formatMemory(memory.limit)}`;
  const freeText = memory.overBytes > 0
    ? `${formatMemory(memory.overBytes)} over the limit`
    : memory.freeBytes > 0
      ? `${formatMemory(memory.freeBytes)} free`
      : "No memory free";
  const filled = memory.limit > 0
    ? Math.min(10, Math.max(memory.usedBytes > 0 ? 1 : 0, Math.round((Math.min(memory.usedBytes, memory.limit) / memory.limit) * 10)))
    : 0;
  return (
    <div className={`memory tone-${memory.tone}`} role="group" aria-label={label}>
      <div className="memory-head">
        <span className="memory-title">{label}</span>
        <span className="memory-value">{usedText}</span>
      </div>
      {theme === "pixel" ? (
        <div className="mem-blocks" role="img" aria-label={`${label}: ${usedText}, ${memory.state}`}>
          {Array.from({ length: 10 }, (_, i) => (
            <i key={i} className={i < filled ? "is-on" : undefined} aria-hidden="true" />
          ))}
        </div>
      ) : (
        <progress
          className="memory-bar"
          max={memory.limit}
          value={Math.min(memory.usedBytes, memory.limit)}
          aria-label={label}
          aria-valuetext={`${usedText}, ${memory.state}`}
        >
          {`${usedText}, ${memory.state}`}
        </progress>
      )}
      <div className="memory-foot">
        <span className="memory-free">{freeText}</span>
        <span className="memory-state">{memory.state}</span>
      </div>
    </div>
  );
}

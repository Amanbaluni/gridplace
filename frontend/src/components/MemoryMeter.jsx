import { formatMemory } from "../board/model/memory.js";

// The whole-app memory meter: a real <progress> (flat solid fill, class-chosen tone) plus the
// numbers in words, so colour is never the only cue. `memory` is a boardMemory()/projectMemory()
// result; `label` overrides the title ("Memory after import" in the upload dialog).
export default function MemoryMeter({ memory, label = "App memory" }) {
  const usedText = `${formatMemory(memory.usedBytes)} of ${formatMemory(memory.limit)}`;
  const freeText = memory.overBytes > 0
    ? `${formatMemory(memory.overBytes)} over the limit`
    : memory.freeBytes > 0
      ? `${formatMemory(memory.freeBytes)} free`
      : "No memory free";
  return (
    <div className={`memory tone-${memory.tone}`} role="group" aria-label={label}>
      <div className="memory-head">
        <span className="memory-title">{label}</span>
        <span className="memory-value">{usedText}</span>
      </div>
      <progress
        className="memory-bar"
        max={memory.limit}
        value={Math.min(memory.usedBytes, memory.limit)}
        aria-label={label}
        aria-valuetext={`${usedText}, ${memory.state}`}
      >
        {`${usedText}, ${memory.state}`}
      </progress>
      <div className="memory-foot">
        <span className="memory-free">{freeText}</span>
        <span className="memory-state">{memory.state}</span>
      </div>
    </div>
  );
}

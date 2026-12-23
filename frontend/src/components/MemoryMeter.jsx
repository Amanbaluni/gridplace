import { formatMemory } from "../board/model/memory.js";
import { cn } from "../lib/utils.js";

// The whole-app memory meter: numbers in words (so colour is never the only cue) plus a
// progressbar whose fill follows the memory tone. `memory` is a boardMemory()/
// projectMemory() result; `label` overrides the title ("Memory after import").
const TONE_BAR = {
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-danger",
};
const TONE_CHIP = {
  ok: "bg-ok-soft text-ok-on-soft",
  warn: "bg-warn-soft text-warn-on-soft",
  danger: "bg-danger-soft text-danger-on-soft",
};

export default function MemoryMeter({ memory, label = "App memory" }) {
  const usedText = `${formatMemory(memory.usedBytes)} of ${formatMemory(memory.limit)}`;
  const freeText = memory.overBytes > 0
    ? `${formatMemory(memory.overBytes)} over the limit`
    : memory.freeBytes > 0
      ? `${formatMemory(memory.freeBytes)} free`
      : "No memory free";
  const pct = memory.limit > 0 ? Math.min(100, (Math.min(memory.usedBytes, memory.limit) / memory.limit) * 100) : 0;
  return (
    <div className="memory grid gap-1.5 border-b border-line/65 pb-2.5" role="group" aria-label={label}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-bold text-ink">{label}</span>
        <span className="memory-value font-mono text-[11px] font-semibold whitespace-nowrap text-muted tabular-nums">{usedText}</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={memory.limit}
        aria-valuenow={Math.min(memory.usedBytes, memory.limit)}
        aria-valuetext={`${usedText}, ${memory.state}`}
        className="block h-1.5 overflow-hidden rounded-pill bg-surface-3"
      >
        <div
          className={cn("h-full rounded-pill", TONE_BAR[memory.tone] ?? TONE_BAR.ok)}
          ref={(el) => { el?.style.setProperty("width", `${pct}%`); }}
        />
      </div>
      <div className="flex min-h-[18px] items-center justify-between gap-2">
        <span className="memory-free text-[10px] text-muted tabular-nums">{freeText}</span>
        <span className={cn("memory-state rounded-chip px-1.5 py-0.5 text-[10px] leading-tight font-bold whitespace-nowrap", TONE_CHIP[memory.tone] ?? TONE_CHIP.ok)}>
          {memory.state}
        </span>
      </div>
    </div>
  );
}

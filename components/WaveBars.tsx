function hashCode(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function resample(values: number[], count: number): number[] {
  if (values.length === count) return values;
  return Array.from({ length: count }, (_, index) => {
    const start = (index / count) * values.length;
    const end = ((index + 1) / count) * values.length;
    let total = 0;
    let amount = 0;
    for (let cursor = Math.floor(start); cursor < Math.ceil(end); cursor += 1) {
      total += values[Math.min(values.length - 1, cursor)] ?? 0;
      amount += 1;
    }
    return amount > 0 ? Math.round(total / amount) : 0;
  });
}

interface WaveBarsProps {
  seed: string;
  active?: boolean;
  bars?: number;
  peaks?: number[];
  className?: string;
}

/** 根据采样 ID 生成稳定波形柱；有真实峰值时优先使用真实波形。 */
export function WaveBars({ seed, active = false, bars = 36, peaks, className = "" }: WaveBarsProps) {
  const seedHash = hashCode(seed);
  const heights = peaks && peaks.length > 0
    ? resample(peaks, Math.max(1, bars))
    : Array.from({ length: bars }, (_, index) => {
        const noise = ((seedHash >> (index % 16)) & 15) / 15;
        const shape = Math.sin((index / bars) * Math.PI) * 0.55 + 0.35;
        return Math.round(Math.min(1, shape * 0.7 + noise * 0.55) * 100);
      });

  return (
    <div className={`flex h-full w-full items-center gap-[1px] ${className}`} aria-hidden="true">
      {heights.map((height, index) => (
        <span
          key={index}
          className={`min-w-[2px] flex-1 rounded-[1px] bg-current ${active ? "wave-bar" : "opacity-90"}`}
          style={{
            height: `${Math.max(10, height)}%`,
            animationDelay: `${(index % 9) * 0.07}s`,
          }}
        />
      ))}
    </div>
  );
}

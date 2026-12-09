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
  active?: boolean;
  bars?: number;
  peaks?: number[];
  className?: string;
}

/** 只画真实峰值波形；没有峰值时明确显示「波形待生成」，不再生成仿真形状。 */
export function WaveBars({ active = false, bars = 36, peaks, className = "" }: WaveBarsProps) {
  if (!peaks || peaks.length === 0) {
    return (
      <div className={`flex h-full w-full items-center justify-center ${className}`} title="波形待生成">
        <span className="text-[9px] leading-none text-fainter">波形待生成</span>
      </div>
    );
  }

  const heights = resample(peaks, Math.max(1, bars));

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

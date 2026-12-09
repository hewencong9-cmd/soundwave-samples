export const WAVEFORM_BARS = 48;

/** 波形峰值：48 段、每段 0–100、下限 6（与既有采样数据格式一致） */
export function isValidWaveform(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length !== WAVEFORM_BARS) return false;
  return value.every((item) => typeof item === "number" && Number.isFinite(item) && item >= 0 && item <= 100);
}

/** 把一段音频的峰值数组规整成页面使用的形态，非法时返回 null */
export function normalizeWaveform(value: unknown): number[] | null {
  if (!isValidWaveform(value)) return null;
  return value.map((item) => Math.max(6, Math.min(100, Math.round(item))));
}

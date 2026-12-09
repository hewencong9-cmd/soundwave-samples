/** BPM 解析与包级展示的统一工具 */

const BPM_MIN = 40;
const BPM_MAX = 300;

export function isValidBpm(value: number): boolean {
  return Number.isFinite(value) && value >= BPM_MIN && value <= BPM_MAX;
}

/**
 * 从文件名 / 标题 / 表单输入解析 BPM。
 * 只认明确写法：`128 BPM`、`90bpm`、`BPM 128`、`_120_`、`-90-`，以及纯数字输入。
 * 范围限定 40–300，避免把编号、年份当速度。
 */
export function parseBpmFromText(input: string | number | null | undefined): number {
  if (typeof input === "number") return isValidBpm(input) ? Math.round(input) : 0;
  const text = String(input ?? "").trim();
  if (!text) return 0;

  // 纯数字：包级输入框里常见
  if (/^\d{2,3}$/.test(text)) {
    const value = Number(text);
    return isValidBpm(value) ? value : 0;
  }

  // 128 BPM / 90bpm（下划线也算非单词字符，172bpm_Cmin 这类能命中）
  const suffix = text.match(/(?:^|[^a-z0-9])(\d{2,3})\s*bpm(?=$|[^a-z0-9])/i);
  if (suffix) {
    const value = Number(suffix[1]);
    if (isValidBpm(value)) return value;
  }

  // BPM 128 / BPM-128
  const prefix = text.match(/(?:^|[^a-z0-9])bpm\s*[^0-9]{0,2}(\d{2,3})(?=$|[^a-z0-9])/i);
  if (prefix) {
    const value = Number(prefix[1]);
    if (isValidBpm(value)) return value;
  }

  // 120-130 / 120~130 / 120–130：范围取较慢的一端
  const range = text.match(/(?:^|[^0-9])(\d{2,3})\s*[-~–]\s*(\d{2,3})(?=$|[^0-9])/);
  if (range) {
    const first = Number(range[1]);
    const second = Number(range[2]);
    if (isValidBpm(first) && isValidBpm(second)) return Math.min(first, second);
  }

  // _120_ / -90-：数字必须被下划线或连字符包住，空格分隔的编号不参与
  for (const match of text.matchAll(/(?:^|[_-])(\d{2,3})(?=[_-]|$)/g)) {
    const value = Number(match[1]);
    if (isValidBpm(value)) return value;
  }

  return 0;
}

/** 把一组逐条 BPM 归纳成包级展示：单值 / 范围 / 多速度 */
export function summarizeBpmValues(values: number[]): string {
  const valid = values.filter(isValidBpm).sort((a, b) => a - b);
  if (valid.length === 0) return "";
  const distinct = Array.from(new Set(valid));
  if (distinct.length === 1) return String(distinct[0]);
  if (distinct.length <= 4) return `${distinct[0]}–${distinct[distinct.length - 1]}`;
  return "多速度";
}

/**
 * 包级展示：只按逐条 BPM 分布归纳。
 * 整包都没有有效 BPM 时返回空串，由界面隐藏或显示「—」，不再回退到包级值造假。
 */
export function summarizePackBpm(samples: Array<{ bpm?: number }>): string {
  return summarizeBpmValues(samples.map((sample) => Number(sample.bpm) || 0));
}

/** 拼上单位；「多速度」本身不再加单位 */
export function bpmWithUnit(label: string, unit: "BPM" | "拍" = "BPM"): string {
  if (!label) return "";
  return label === "多速度" ? label : `${label} ${unit}`;
}

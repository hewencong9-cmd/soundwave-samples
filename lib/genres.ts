/** 采样风格（genre）统一使用英文标签；无法识别时留空，不做猜测 */
export const GENRE_LABELS = [
  "Hip Hop",
  "Trap",
  "Drill",
  "R&B",
  "Lo-Fi",
  "House",
  "Techno",
  "Dubstep",
  "Drum & Bass",
  "EDM",
  "Funk",
  "Soul",
  "Jazz",
  "Ambient",
  "Chill Out",
  "Cinematic",
  "Vocal",
] as const;

export type GenreLabel = (typeof GENRE_LABELS)[number];

/** 历史中文分类 → 英文标签；只做同义翻译，不改变分类含义 */
const LEGACY_GENRE_MAP: Record<string, string> = {
  嘻哈: "Hip Hop",
  陷阱: "Trap",
  放克: "Funk",
  灵魂乐: "Soul",
  爵士: "Jazz",
  低保真: "Lo-Fi",
  浩室: "House",
  氛围: "Ambient",
  鼓组: "Drums",
  鼓点: "Drums",
  打击乐: "Drums",
  弦乐: "Strings",
  贝斯: "Bass",
  贝司: "Bass",
  钢琴: "Piano",
  键盘: "Keys",
  合成器: "Synth",
  人声: "Vocal",
  旋律: "Melody",
  吉他: "Guitar",
  电子: "EDM",
  电子舞曲: "EDM",
};

// 旧分类里的器乐类别也保留为英文名，但不再参与自动推断（避免把风格写成乐器）
const EXTRA_LEGACY_LABELS = new Set(["Drums", "Strings", "Bass", "Piano", "Keys", "Synth", "Melody", "Guitar"]);

export function isGenreLabel(value: unknown): value is GenreLabel {
  return (
    typeof value === "string" &&
    ((GENRE_LABELS as readonly string[]).includes(value) || EXTRA_LEGACY_LABELS.has(value))
  );
}

/** 把已有取值翻成英文；已经是英文的自定义值原样保留，中文且无法映射的返回空串 */
export function toEnglishGenre(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const mapped = LEGACY_GENRE_MAP[text];
  if (mapped) return mapped;
  if (isGenreLabel(text)) return text;
  // 已经是英文风格名的自定义值保留；中文 / 其他语言无法映射时留空
  if (/^[A-Za-z0-9 &+/#'-]+$/.test(text)) return text;
  return "";
}

const GENRE_RULES: ReadonlyArray<readonly [GenreLabel, RegExp]> = [
  ["Hip Hop", /\bhip\s*[-_]?\s*hop\b|\bboom\s*[-_]?\s*bap\b|嘻哈/i],
  ["Drill", /\bdrill\b/i],
  ["Trap", /\btrap\b/i],
  ["R&B", /\br\s*&\s*b\b|\brnb\b|节奏布鲁斯/i],
  ["Lo-Fi", /\blo\s*[-_]?\s*fi\b/i],
  ["EDM", /\bedm\b|电子舞曲/i],
  ["House", /\bhouse\b|浩室/i],
  ["Techno", /\btechno\b/i],
  ["Drum & Bass", /\bdrum\s*[-_&]?\s*(and|n)?\s*bass\b|\bdnb\b|\bd\s*&\s*b\b|鼓打贝斯/i],
  ["Dubstep", /\bdubstep\b/i],
  ["Chill Out", /\bchill\s*out\b|弛放/i],
  ["Cinematic", /\bcinematic\b|电影配乐/i],
  ["Funk", /\bfunk\b|放克/i],
  ["Soul", /\bsoul\b|灵魂乐/i],
  ["Jazz", /\bjazz\b|爵士/i],
  ["Ambient", /\bambient\b|氛围/i],
  ["Vocal", /\bvocal|\bvoice\b|人声/i],
];

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ")
    .trim();
}

/** 只按风格词推断，不把 Kick/Snare/Bass 这类乐器词当成风格 */
export function inferGenreFromText(...texts: Array<string | undefined | null>): GenreLabel | "" {
  const joined = normalizeText(texts.filter(Boolean).join(" "));
  if (!joined) return "";
  for (const [label, pattern] of GENRE_RULES) {
    if (pattern.test(joined)) return label;
  }
  return "";
}

/**
 * 存量重算：先用采样包名 / 标题里的风格词推断；
 * 推断不到时保留原分类的含义，把历史中文标签翻成英文；仍无法识别则留空。
 */
export function classifyGenre(input: {
  title?: string | null;
  pack?: string | null;
  current?: string | null;
}): string {
  const inferred = inferGenreFromText(input.pack, input.title);
  if (inferred) return inferred;
  return toEnglishGenre(input.current);
}

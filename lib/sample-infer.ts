/** 从文件夹名 / ZIP 名 / 文件名推断采样包元数据，识别不到就留空，不做猜测 */

import { parseBpmFromText } from "@/lib/bpm";
import { inferGenreFromText } from "@/lib/genres";

export interface InferInput {
  /** 文件夹名或 ZIP 名（可带扩展名） */
  sourceName?: string;
  /** 选中的文件相对路径列表 */
  names: string[];
}

export interface InferredFields {
  pack: string;
  slug: string;
  bpm: string;
  genre: string;
  free: boolean;
}

const AUDIO_EXT = /\.(wav|mp3|ogg|flac)$/i;

/** 去掉日期、版本号、track 编号、「samples / 采样包」这类噪声词，保留可读主体 */
function stripNoise(raw: string): string {
  let text = raw.replace(/\.[a-z0-9]+$/i, "");
  text = text.replace(/^\s*\d{1,3}\s*[._-]+\s*/, " ");
  text = text.replace(/[（(]\s*\d{1,3}\s*[)）]/g, " ");
  // 先把分隔符统一成空格，后面的 \b 才能正确切分 dark_marc_strings 这类名字
  text = text.replace(/[_\-+./]+/g, " ");
  text = text.replace(/(^|\s)(19|20)\d{2}\s*(0?[1-9]|1[0-2])\s*(0?[1-9]|[12]\d|3[01])(?=\s|$)/g, "$1 ");
  text = text.replace(/(^|\s)(19|20)\d{2}(?=\s|$)/g, "$1 ");
  text = text.replace(/(^|\s)(v|ver|vol|version|part|pt)\s*\d{1,3}(?=\s|$)/gi, "$1 ");
  text = text.replace(/(^|\s)\d{2,3}\s*bpm(?=\s|$)/gi, "$1 ");
  text = text.replace(/(^|\s)bpm\s*\d{2,3}(?=\s|$)/gi, "$1 ");
  text = text.replace(/(^|\s)(free|免费)(?=\s|$)/gi, "$1 ");
  text = text.replace(/新建文件夹|未命名|untitled|new\s*folder/gi, " ");
  text = text.replace(/\b(sample\s*packs?|samples?|loops?|packs?|kits?)\b/gi, " ");
  text = text.replace(/采样包|采样合集|采样|音色包|合集|精选/g, " ");
  text = text.replace(/(.{2,})包$/, "$1");
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

function titleCase(text: string): string {
  if (!text) return "";
  if (/[A-Z]/.test(text)) return text;
  return text.replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

function asciiSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** 中文常见词转英文，供无法直接得到 ASCII slug 时兜底 */
const WORD_MAP: Array<[RegExp, string]> = [
  [/采样包|音色包|采样合集|采样|合集|精选/, "pack"],
  [/鼓组|鼓点|打击乐|鼓/, "drums"],
  [/弦乐|弦/, "strings"],
  [/贝斯|贝司|低音/, "bass"],
  [/钢琴|键盘/, "piano"],
  [/合成器/, "synth"],
  [/人声|演唱/, "vocal"],
  [/吉他/, "guitar"],
  [/旋律/, "melody"],
  [/氛围|环境/, "ambient"],
  [/嘻哈|说唱/, "hiphop"],
  [/循环/, "loops"],
  [/包/, "pack"],
];

function keywordSlug(text: string): string {
  let mapped = text;
  for (const [pattern, word] of WORD_MAP) mapped = mapped.replace(pattern, ` ${word} `);
  return asciiSlug(mapped);
}

function deterministicSuffix(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(6, "0").slice(-6);
}

function firstAudioBase(names: string[]): string {
  const audio = names.find((name) => AUDIO_EXT.test(name)) ?? names[0] ?? "";
  const base = (audio.split("/").pop() || audio).replace(/\.[a-z0-9]+$/i, "");
  const cleaned = base.replace(/^\s*\d{1,3}\s*[._-]+\s*/, "").trim();
  if (/^\d+$/.test(cleaned)) return "";
  return cleaned;
}

function topFolder(names: string[]): string {
  const withFolder = names.find((name) => name.includes("/"));
  if (!withFolder) return "";
  const parts = withFolder.split("/");
  return parts.length > 1 ? parts[0] : "";
}

function inferPack(input: InferInput): string {
  const candidates = [input.sourceName ?? "", topFolder(input.names), firstAudioBase(input.names)];
  for (const candidate of candidates) {
    const cleaned = titleCase(stripNoise(candidate));
    if (cleaned && /[a-z0-9\u4e00-\u9fa5]/i.test(cleaned)) return cleaned;
  }
  return "";
}

/** slug 必须可读：至少 2 个字符且包含字母 */
function readableSlug(value: string): string {
  return value.length >= 2 && /[a-z]/.test(value) ? value : "";
}

/** 由单个名称得到确定、可读的 slug：ASCII 优先，其次中文关键词，最后确定性短后缀 */
export function slugFromName(name: string): string {
  const ascii = readableSlug(asciiSlug(name));
  if (ascii) return ascii;
  const mapped = readableSlug(keywordSlug(name));
  if (mapped) return mapped;
  const trimmed = name.trim();
  return trimmed ? `pack-${deterministicSuffix(trimmed)}` : "";
}

function inferSlug(pack: string, names: string[]): string {
  const fromPack = readableSlug(asciiSlug(pack));
  if (fromPack) return fromPack;

  const fromKeywords = readableSlug(keywordSlug(pack));
  if (fromKeywords) return fromKeywords;

  const fromFile = readableSlug(asciiSlug(firstAudioBase(names)));
  if (fromFile) return fromFile;

  return slugFromName(pack);
}

function inferBpm(texts: string[]): string {
  for (const text of texts) {
    const value = parseBpmFromText(text);
    if (value) return String(value);
  }
  return "";
}

/** 调性解析统一由 lib/key 提供，这里保留原有导出，避免调用方大改 */
export { inferKeyFromName } from "@/lib/key";

function inferFree(texts: string[]): boolean {
  return texts.some((text) => {
    const normalized = text.replace(/\.[a-z0-9]+$/i, "").replace(/[_\-./]+/g, " ");
    return /(^|\s)(free|免费)(?=\s|$)/i.test(normalized) || /免费/.test(text);
  });
}

export function inferSampleFields(input: InferInput): InferredFields {
  const names = input.names.filter(Boolean);
  const sourceName = input.sourceName ?? "";
  const texts = [sourceName, ...names];
  const pack = inferPack(input);
  return {
    pack,
    slug: inferSlug(pack, names),
    bpm: inferBpm(texts),
    genre: inferGenreFromText(sourceName, ...names),
    free: inferFree(texts),
  };
}

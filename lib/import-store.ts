import { promises as fs } from "node:fs";
import path from "node:path";

export interface ImportedSample {
  id: string;
  title: string;
  pack: string;
  type: string;
  genre: string;
  /** 该条采样自己的 BPM，逐条从文件名解析；解析不到为 0 */
  bpm: number;
  /** 上传时填写的包级 BPM，仅作包级参考，不参与采样行显示 */
  packBpm?: number;
  key: string;
  tags: string[];
  length: string;
  audioUrl: string;
  imageUrl: string;
  /** 替换封面前使用的旧封面地址，用于回退；旧文件仍保留在云存储 */
  previousImageUrl?: string;
  price: number;
  downloads: string;
  description: string;
  /** 包级介绍文案，同一采样包内的记录保持一致；为空时详情页使用默认介绍 */
  packDescription?: string;
  /** 包级预览音频地址（demo / preview / 试听），不属于采样条目 */
  packPreviewUrl?: string;
  /** 包级预览音频文件名，便于管理员识别 */
  packPreviewName?: string;
  /** 包级 MIDI 附件 zip 地址（整包共用，不属于采样条目） */
  packMidiUrl?: string;
  /** 包级 MIDI 附件下载文件名 */
  packMidiName?: string;
  /** 包级 MIDI 附件大小（字节） */
  packMidiSize?: number;
  free: boolean;
  uploaded: boolean;
  waveform?: number[];
  /** 乐器分类，取值见 lib/instruments.ts；文件名无法识别时留空 */
  instrument?: string;
  /** 上传时的相对目录（不含文件名），用于按目录判定大类；老数据没有该字段 */
  relativeDir?: string;
  /** 旧音频分析置信度；文件名分类不再写入 */
  instrumentConfidence?: number;
  /** 管理员手动指定后为 true，自动分析不会覆盖 */
  instrumentManual?: boolean;
  instrumentNote?: string;
  /** 调性自动分析置信度 0–1 */
  keyConfidence?: number;
  /** 管理员手动改过调性后为 true，自动补齐不会覆盖 */
  keyManual?: boolean;
}

export const ROOT = process.cwd();
export const DATA_DIR = path.join(ROOT, "data", "imports");
export const AUDIO_DIR = path.join(DATA_DIR, "audio");
export const COVER_DIR = path.join(DATA_DIR, "covers");
/** 逐文件上传模式下，包级 MIDI zip 的本地存放目录 */
export const MIDI_DIR = path.join(DATA_DIR, "midi");
export const STORE_FILE = path.join(ROOT, "data", "imported-samples.json");

export const AUDIO_EXT = new Set([".wav", ".mp3", ".ogg", ".flac"]);
export const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

/** 单文件预检上限：网关整包上限 10MB，留出 multipart 开销 */
export const MAX_UPLOAD_BYTES = Math.floor(9.5 * 1024 * 1024);

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "sample"
  );
}

export function extOf(name: string): string {
  return path.extname(name).toLowerCase();
}

export function baseName(name: string): string {
  return path.basename(name).replace(/\.[^.]+$/, "");
}

/** 取相对路径里的目录部分（统一正斜杠）；纯文件名返回空串 */
export function relativeDirOf(name: string): string {
  const parts = String(name ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  parts.pop();
  return parts.join("/");
}

export function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/** 统一时长文本：只接受 m:ss / mm:ss，非法值返回空串交给调用方兜底 */
export function normalizeLength(value: unknown): string {
  const text = String(value ?? "").trim();
  return /^\d{1,3}:[0-5]\d$/.test(text) ? text : "";
}

export async function readImportedSamples(): Promise<ImportedSample[]> {
  try {
    const raw = await fs.readFile(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ImportedSample[]) : [];
  } catch {
    return [];
  }
}

export async function writeImportedSamples(samples: ImportedSample[]): Promise<void> {
  await fs.mkdir(path.dirname(STORE_FILE), { recursive: true });
  await fs.writeFile(STORE_FILE, JSON.stringify(samples, null, 2), "utf8");
}

let storeQueue: Promise<unknown> = Promise.resolve();

/** 串行化读改写，避免逐文件上传时并发覆盖 store */
export function withImportLock<T>(task: () => Promise<T>): Promise<T> {
  const run = storeQueue.then(task, task);
  storeQueue = run.catch(() => undefined);
  return run;
}

export async function findCoverUrl(slug: string): Promise<string | null> {
  try {
    const files = await fs.readdir(COVER_DIR);
    const match = files.find((file) => file.startsWith(`${slug}.`));
    return match ? `/api/imported-cover/${match}` : null;
  } catch {
    return null;
  }
}

export async function saveCover(slug: string, ext: string, data: Uint8Array): Promise<string> {
  await fs.mkdir(COVER_DIR, { recursive: true });
  try {
    const files = await fs.readdir(COVER_DIR);
    await Promise.all(
      files
        .filter((file) => file.startsWith(`${slug}.`))
        .map((file) => fs.unlink(path.join(COVER_DIR, file)).catch(() => undefined)),
    );
  } catch {
    // 目录不存在时忽略
  }
  const fileName = `${slug}${ext}`;
  await fs.writeFile(path.join(COVER_DIR, fileName), data);
  return `/api/imported-cover/${fileName}`;
}

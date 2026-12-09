import { unzipSync, zipSync } from "fflate";

/** 单文件预检上限：平台网关整包上限 10MB，留出 multipart 开销 */
export const MAX_SINGLE_BYTES = Math.floor(9.5 * 1024 * 1024);

export const AUDIO_EXT = /\.(wav|mp3|ogg|flac)$/i;
export const IMAGE_EXT = /\.(jpg|jpeg|png|webp)$/i;
/** MIDI 源文件：上传时自动打包成一个 zip，作为包级附件 */
export const MIDI_EXT = /\.(mid|midi)$/i;

export interface PickedFile {
  /** 原始文件对象 */
  file: File;
  /** 相对路径，用于识别重名和生成 id */
  name: string;
}

interface DirectoryHandle {
  kind: "file" | "directory";
  name: string;
  values(): AsyncIterable<DirectoryHandle>;
  getFile(): Promise<File>;
}

export function formatSize(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/** 小于 1MB 时用 KB，避免 MIDI 包显示成 0.0MB */
export function formatShortSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function baseNameOf(name: string): string {
  return (name.split("/").pop() || name).replace(/\.[^.]+$/, "");
}

export function extOf(name: string): string {
  const match = name.toLowerCase().match(/\.[a-z0-9]+$/);
  return match ? match[0] : "";
}

export function slugifyClient(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/\.[a-z0-9]+$/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || ""
  );
}

/** 云存储路径只保留字母、数字、中文和少量安全符号 */
export function safeCloudName(name: string, used: Set<string>): string {
  const base = baseNameOf(name)
    .replace(/[^\w\u4e00-\u9fa5.!*-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "sample";
  const ext = extOf(name);
  let candidate = `${base}${ext}`;
  let index = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}${ext}`;
    index += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function unpackZip(zip: File): Promise<PickedFile[]> {
  const extracted = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  const entries: PickedFile[] = [];
  for (const [rawName, data] of Object.entries(extracted)) {
    if (rawName.endsWith("/")) continue;
    if (rawName.startsWith("__MACOSX/") || rawName.split("/").some((part) => part.startsWith("."))) continue;
    entries.push({ file: new File([data], rawName.split("/").pop() || "sample"), name: rawName });
  }
  return entries;
}

/** 把选中的 .mid / .midi 自动打包成一个 zip，作为包级附件上传 */
export async function buildMidiZip(entries: PickedFile[], packName: string): Promise<File> {
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  for (const entry of entries) {
    const rawPath = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = rawPath.split("/");
    if (!rawPath || parts.some((part) => !part || part === ".." || part.startsWith("."))) continue;
    let path = rawPath;
    let index = 2;
    while (used.has(path.toLowerCase())) {
      const dot = rawPath.lastIndexOf(".");
      path = dot > 0 ? `${rawPath.slice(0, dot)}-${index}${rawPath.slice(dot)}` : `${rawPath}-${index}`;
      index += 1;
    }
    used.add(path.toLowerCase());
    files[path] = new Uint8Array(await entry.file.arrayBuffer());
  }
  if (Object.keys(files).length === 0) throw new Error("没有可打包的 MIDI 文件");
  const zip = zipSync(files, { level: 6 });
  const base = (packName.trim() || "MIDI").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60);
  return new File([zip], `${base} MIDI.zip`, { type: "application/zip" });
}

export function fromFileList(files: FileList): PickedFile[] {
  return Array.from(files).map((file) => ({
    file,
    name: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }));
}

/** 优先使用目录选择器；不支持时返回 null，由调用方回退到 input[webkitdirectory] */
export async function pickDirectory(): Promise<{ name: string; files: PickedFile[] } | null> {
  const picker = (window as unknown as { showDirectoryPicker?: () => Promise<DirectoryHandle> }).showDirectoryPicker;
  if (!picker) return null;
  const root = await picker();
  const collected: PickedFile[] = [];
  const walk = async (handle: DirectoryHandle, prefix: string) => {
    for await (const entry of handle.values()) {
      if (entry.kind === "file") {
        collected.push({ file: await entry.getFile(), name: `${prefix}${entry.name}` });
      } else {
        await walk(entry, `${prefix}${entry.name}/`);
      }
    }
  };
  await walk(root, "");
  return { name: root.name, files: collected };
}

/** 常见封面文件名：cover / artwork / folder / front / 封面，优先于其他图片 */
const COVER_NAME = /(^|[\s._-])(cover|artwork|folder|front|封面)([\s._-]|$)/i;

export function splitEntries(entries: PickedFile[]): { audio: PickedFile[]; cover: PickedFile | null } {
  const images = entries.filter((entry) => IMAGE_EXT.test(entry.name));
  const namedCover = images.find((entry) => COVER_NAME.test(baseNameOf(entry.name)));
  return {
    audio: entries.filter((entry) => AUDIO_EXT.test(entry.name)),
    cover: namedCover ?? images[0] ?? null,
  };
}

export function friendlyUploadError(caught: unknown): string {
  if (!(caught instanceof Error)) return "上传失败，请稍后再试";
  const raw = caught.message;
  if (/request_timeout|request timeout|gateway timeout|504/i.test(raw)) {
    return "请求超时：线上网关约 30 秒会中断单个请求。登记已按耗时自动拆成小批，失败批次会自动再拆半重试；已完成条目不会重复登记。";
  }
  if (/NetworkError|NotWorkError|Failed to fetch|Load failed|network/i.test(raw)) {
    return "上传请求被中断：请确认网络正常，或改用另一种上传方式重试。";
  }
  if (/JSON|Unexpected token|Unexpected end/i.test(raw)) {
    return "服务器返回了无法识别的响应，可能是平台网关拦截了请求；请重试，或减少单次上传的文件。";
  }
  return raw;
}

/** 云存储未配置、规则未生效或域名未放行时，统一提示走兜底 */
export function isStorageNotReady(caught: unknown): boolean {
  if (!(caught instanceof Error)) return false;
  return /permission|denied|forbidden|unauthori[sz]ed|403|401|acl|security|rule|cors|network|failed to fetch|load failed|not\s*configured|invalid env/i.test(
    caught.message,
  );
}

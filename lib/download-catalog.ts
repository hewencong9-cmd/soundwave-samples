import { promises as fs } from "node:fs";
import path from "node:path";
import { samples as staticSamples, type Sample } from "@/lib/data";
import { readSamples } from "@/lib/sample-store";

const AUDIO_TYPES: Record<string, string> = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

/** 下载时使用的服务端采样清单（云端清单优先，构建期数据兜底） */
export async function listAllSamples(): Promise<Sample[]> {
  try {
    const imported = await readSamples();
    return [...(imported as Sample[]), ...staticSamples];
  } catch {
    return [...staticSamples];
  }
}

export async function findSampleById(id: string): Promise<Sample | null> {
  const all = await listAllSamples();
  return all.find((sample) => sample.id === id) ?? null;
}

export async function findPackSamples(pack: string): Promise<Sample[]> {
  const all = await listAllSamples();
  return all.filter((sample) => sample.pack === pack);
}

export function audioExtOf(url: string): string {
  try {
    const ext = path.extname(new URL(url, "http://local").pathname).toLowerCase();
    return AUDIO_TYPES[ext] ? ext : ".wav";
  } catch {
    return ".wav";
  }
}

export function audioContentType(ext: string): string {
  return AUDIO_TYPES[ext] ?? "audio/wav";
}

function safeName(value: string, fallback: string): string {
  const cleaned = value.replace(/[\\/:*?"<>|\r\n]+/g, "-").trim();
  return cleaned || fallback;
}

export function sampleDownloadName(sample: Sample): string {
  return `${safeName(sample.title, "sample")}${audioExtOf(sample.audioUrl)}`;
}

export function packDownloadName(pack: string): string {
  return `${safeName(pack, "pack")}.zip`;
}

async function readLocal(candidates: string[]): Promise<Uint8Array | null> {
  for (const candidate of candidates) {
    try {
      const data = await fs.readFile(candidate);
      return new Uint8Array(data);
    } catch {
      // 继续尝试下一个位置
    }
  }
  return null;
}

/**
 * 读取采样音频原始字节。
 * 本地导入的采样在 data/imports/audio；历史静态采样在 private/audio 或 public。
 * 云端采样直接回源拉取，下载仍然只通过本站签名链接暴露。
 */
export async function readSampleAudio(sample: Sample): Promise<Uint8Array | null> {
  const raw = sample.audioUrl;
  if (!raw) return null;

  let url: URL;
  try {
    url = new URL(raw, "http://local");
  } catch {
    return null;
  }

  const fileName = path.basename(url.pathname);
  if (!fileName) return null;

  if (url.origin === "http://local") {
    if (url.pathname.startsWith("/api/imported-audio/")) {
      return readLocal([path.join(process.cwd(), "data", "imports", "audio", fileName)]);
    }
    if (url.pathname.startsWith("/api/imported-cover/")) return null;

    return readLocal([
      path.join(process.cwd(), "private", "audio", fileName),
      path.join(process.cwd(), "public", url.pathname.replace(/^\/+/, "")),
      path.join(process.cwd(), "public", "audio", fileName),
    ]);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const response = await fetch(url.toString(), { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

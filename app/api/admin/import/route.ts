import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { unzipSync } from "fflate";
import { analyzeWav } from "@/lib/wav";
import { analyzeMp3 } from "@/lib/mp3";
import { durationFromAudioBuffer } from "@/lib/audio-duration";
import { inferKeyFromName } from "@/lib/sample-infer";
import { classifyInstrumentForImport } from "@/lib/instrument-audio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, "data", "imports");
const AUDIO_DIR = path.join(DATA_DIR, "audio");
const COVER_DIR = path.join(DATA_DIR, "covers");
const STORE_FILE = path.join(ROOT, "data", "imported-samples.json");
const AUDIO_EXT = new Set([".wav", ".mp3", ".ogg", ".flac"]);
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

interface ImportedSample {
  id: string;
  title: string;
  pack: string;
  type: string;
  genre: string;
  bpm: number;
  key: string;
  tags: string[];
  length: string;
  audioUrl: string;
  imageUrl: string;
  price: number;
  downloads: string;
  description: string;
  packDescription?: string;
  free: boolean;
  uploaded: boolean;
  waveform?: number[];
  instrument?: string;
  /** 上传时的相对目录，用于按目录判定大类 */
  relativeDir?: string;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "sample";
}

function extOf(name: string): string {
  return path.extname(name).toLowerCase();
}

function baseName(name: string): string {
  return path.basename(name).replace(/\.[^.]+$/, "");
}

/** 取相对路径里的目录部分（统一正斜杠）；纯文件名返回空串 */
function relativeDirOf(name: string): string {
  const parts = String(name ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  parts.pop();
  return parts.join("/");
}

function readStore(): Promise<ImportedSample[]> {
  return fs.readFile(STORE_FILE, "utf8").then(
    (raw) => {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as ImportedSample[]) : [];
    },
    () => []
  );
}

function writeStore(samples: ImportedSample[]): Promise<void> {
  return fs.mkdir(path.dirname(STORE_FILE), { recursive: true }).then(() =>
    fs.writeFile(STORE_FILE, JSON.stringify(samples, null, 2), "utf8")
  );
}

function isFile(value: FormDataEntryValue | null): value is File {
  return Boolean(value) && typeof value !== "string" && typeof (value as File).arrayBuffer === "function";
}

export async function POST(request: Request) {
  try {
    return await handleImport(request);
  } catch (caught) {
    console.error("[admin/import] 写入失败", caught);
    return NextResponse.json(
      {
        ok: false,
        error:
          "服务器无法写入采样文件：线上部署的文件系统可能只读或为临时目录。请改用下方 manifest 流程，在本地运行 npm run import:samples 后重新部署。",
      },
      { status: 500 }
    );
  }
}

async function handleImport(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "无法读取上传内容" }, { status: 400 });
  }

  const zipFile = form.get("zip");
  const folderFiles = form.getAll("files").filter(isFile);
  const entries = new Map<string, Uint8Array>();

  if (isFile(zipFile) && zipFile.size > 0) {
    const header = new Uint8Array(await zipFile.slice(0, 8).arrayBuffer());
    if (header[0] === 0x52 && header[1] === 0x61 && header[2] === 0x72 && header[3] === 0x21) {
      return NextResponse.json(
        { ok: false, error: "这是 RAR 压缩包，不是 ZIP。请先解压成音频文件，再把音频文件夹压缩成 ZIP 上传。" },
        { status: 400 }
      );
    }
    if (header[0] !== 0x50 || header[1] !== 0x4b) {
      return NextResponse.json(
        { ok: false, error: "文件不是有效的 ZIP。请确认没有把 RAR/7z 改名为 .zip。" },
        { status: 400 }
      );
    }
    try {
      const zipped = unzipSync(new Uint8Array(await zipFile.arrayBuffer()));
      for (const [name, data] of Object.entries(zipped)) {
        if (!name.endsWith("/")) entries.set(name, data);
      }
    } catch {
      return NextResponse.json({ ok: false, error: "ZIP 解析失败，可能是加密压缩包或 ZIP64 格式；请重新压缩成普通 ZIP。" }, { status: 400 });
    }
  } else if (folderFiles.length > 0) {
    for (const file of folderFiles) {
      if (file.size === 0) continue;
      const name = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      entries.set(name, new Uint8Array(await file.arrayBuffer()));
    }
  } else {
    return NextResponse.json({ ok: false, error: "请上传 ZIP 或选择文件夹" }, { status: 400 });
  }

  const rootName = [...entries.keys()][0]?.split("/")[0] || "soundwave";
  const manifestEntry = [...entries.entries()].find(([name]) => name.toLowerCase().endsWith("manifest.json"));
  let manifest: Record<string, unknown> = {};
  if (manifestEntry) {
    try {
      manifest = JSON.parse(new TextDecoder().decode(manifestEntry[1])) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "manifest.json 解析失败" }, { status: 400 });
    }
  }

  const field = (name: string) => String(form.get(name) ?? "").trim();
  const folderName = field("folderName");
  const pack = field("pack") || folderName || String(manifest.pack ?? "") || baseName(rootName) || "新采样包";
  const slug = slugify(field("slug") || String(manifest.slug ?? "") || pack);
  const genre = field("genre") || String(manifest.genre ?? "") || "氛围";
  const bpm = Number(field("bpm") || manifest.bpm || 0) || 0;
  const packDescription = field("packDescription") || String(manifest.packDescription ?? "") || "";
  const free = field("free") === "1" || Boolean(manifest.free);

  const audioEntries = [...entries.entries()].filter(([name]) => AUDIO_EXT.has(extOf(name)));
  if (audioEntries.length === 0) {
    return NextResponse.json({ ok: false, error: "没有找到音频文件（支持 wav / mp3 / ogg / flac）" }, { status: 400 });
  }

  const coverEntry = [...entries.entries()].find(([name]) => IMAGE_EXT.has(extOf(name)));
  const manifestSamples = Array.isArray(manifest.samples) ? (manifest.samples as Record<string, unknown>[]) : [];
  const existing = await readStore();
  const usedIds = new Set(existing.map((sample) => sample.id));
  const created: ImportedSample[] = [];
  const lengthFailures: Array<{ title: string; ext: string; reason: string }> = [];

  await fs.mkdir(AUDIO_DIR, { recursive: true });
  await fs.mkdir(COVER_DIR, { recursive: true });

  let coverUrl = "/assets/cover-lofi.jpg";
  if (coverEntry) {
    const coverExt = extOf(coverEntry[0]);
    const coverName = `${slug}${coverExt}`;
    await fs.writeFile(path.join(COVER_DIR, coverName), coverEntry[1]);
    coverUrl = `/api/imported-cover/${coverName}`;
  }

  for (const [name, data] of audioEntries) {
    const ext = extOf(name);
    const base = slugify(baseName(name));
    let id = `imported-${slug}-${base}`;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `imported-${slug}-${base}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);

    const fileName = `${id}${ext}`;
    // WAV 读头解析；MP3 用小型 WASM 解码器兜底
    const analysis = ext === ".wav" ? analyzeWav(data) : ext === ".mp3" ? await analyzeMp3(data) : null;
    if (ext === ".mp3" && !analysis) {
      return NextResponse.json(
        { ok: false, error: `无法解析 MP3 文件「${name}」：文件可能已损坏或不是有效的 MP3，请重新导出后再上传。` },
        { status: 400 }
      );
    }
    await fs.writeFile(path.join(AUDIO_DIR, fileName), data);
    const manifestItem = manifestSamples.find((sample) => path.basename(String(sample.file ?? "")) === path.basename(name));
    const title = String(manifestItem?.title ?? baseName(name)) || baseName(name);
    const bpmFromName = Number(title.match(/(\d{2,3})\s*bpm/i)?.[1] ?? 0);
    const typeFromName = /one[\s-]?shot/i.test(title) ? "单次" : String(manifestItem?.type ?? manifest.type ?? "循环");
    const serverLength = analysis?.length ?? durationFromAudioBuffer(data, ext)?.length;
    const length = serverLength || "—";
    if (length === "—") {
      lengthFailures.push({ title, ext, reason: "服务端无法从文件头解析时长" });
    }
    // 目录 → 文件名 → 音频兜底；MP3 复用 mpg123 解出的 PCM
    const relativeDir = relativeDirOf(name);
    const audioSource =
      ext === ".wav"
        ? data
        : ext === ".mp3" && analysis && "pcm" in analysis
          ? (analysis as { pcm?: import("@/lib/audio-features").DecodedPcm }).pcm ?? null
          : null;
    const instrumentResult = classifyInstrumentForImport(relativeDir, title, audioSource);

    created.push({
      id,
      title,
      pack,
      type: typeFromName,
      genre: String(manifestItem?.genre ?? genre),
      bpm: Number(manifestItem?.bpm ?? bpm) || bpmFromName,
      key: inferKeyFromName(title) || String(manifestItem?.key ?? ""),
      tags: Array.isArray(manifestItem?.tags) ? (manifestItem.tags as string[]) : [],
      length,
      audioUrl: `/api/imported-audio/${fileName}`,
      imageUrl: coverUrl,
      price: Number(manifestItem?.price ?? manifest.price ?? 5) || 5,
      downloads: "0",
      description: `${pack} · ${title}`,
      packDescription: packDescription || undefined,
      free: Boolean(manifestItem?.free ?? free),
      uploaded: false,
      waveform: analysis?.peaks,
      instrument: instrumentResult.instrument || undefined,
      relativeDir: relativeDir || undefined,
      ...(instrumentResult.source === "audio" ? { instrumentConfidence: instrumentResult.confidence } : {}),
    });
  }

  await writeStore([...created, ...existing]);
  if (lengthFailures.length > 0) {
    console.warn(`[admin/import] ${lengthFailures.length} 条采样未能写入时长`, lengthFailures.slice(0, 10));
  }
  return NextResponse.json({
    ok: true,
    imported: created.length,
    samples: created,
    pack,
    slug,
    lengthFailures,
    lengthFailureCount: lengthFailures.length,
  });
}

export async function GET() {
  return NextResponse.json({ samples: await readStore() });
}

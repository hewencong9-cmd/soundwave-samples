import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { unzipSync } from "fflate";
import { analyzeWav } from "@/lib/wav";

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
  free: boolean;
  uploaded: boolean;
  waveform?: number[];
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
  const key = field("key") || String(manifest.key ?? "") || "";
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
    await fs.writeFile(path.join(AUDIO_DIR, fileName), data);
    const manifestItem = manifestSamples.find((sample) => path.basename(String(sample.file ?? "")) === path.basename(name));
    const title = String(manifestItem?.title ?? baseName(name)) || baseName(name);
    const bpmFromName = Number(title.match(/(\d{2,3})\s*bpm/i)?.[1] ?? 0);
    const typeFromName = /one[\s-]?shot/i.test(title) ? "单次" : String(manifestItem?.type ?? manifest.type ?? "循环");
    const analysis = ext === ".wav" ? analyzeWav(data) : null;

    created.push({
      id,
      title,
      pack,
      type: typeFromName,
      genre: String(manifestItem?.genre ?? genre),
      bpm: Number(manifestItem?.bpm ?? bpm) || bpmFromName,
      key: String(manifestItem?.key ?? key),
      tags: Array.isArray(manifestItem?.tags) ? (manifestItem.tags as string[]) : [],
      length: analysis?.length ?? "—",
      audioUrl: `/api/imported-audio/${fileName}`,
      imageUrl: coverUrl,
      price: Number(manifestItem?.price ?? manifest.price ?? 5) || 5,
      downloads: "0",
      description: `${pack} · ${title}`,
      free: Boolean(manifestItem?.free ?? free),
      uploaded: false,
      waveform: analysis?.peaks,
    });
  }

  await writeStore([...created, ...existing]);
  return NextResponse.json({ ok: true, imported: created.length, samples: created, pack, slug });
}

export async function GET() {
  return NextResponse.json({ samples: await readStore() });
}

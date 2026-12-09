import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import {
  AUDIO_DIR,
  AUDIO_EXT,
  IMAGE_EXT,
  MAX_UPLOAD_BYTES,
  MIDI_DIR,
  baseName,
  extOf,
  findCoverUrl,
  formatBytes,
  normalizeLength,
  readImportedSamples,
  relativeDirOf,
  saveCover,
  slugify,
  withImportLock,
  writeImportedSamples,
  type ImportedSample,
} from "@/lib/import-store";
import { analyzeWav } from "@/lib/wav";
import { analyzeMp3 } from "@/lib/mp3";
import { durationFromAudioBuffer } from "@/lib/audio-duration";
import { normalizeWaveform } from "@/lib/waveform";
import { inferKeyFromName } from "@/lib/sample-infer";
import { parseBpmFromText } from "@/lib/bpm";
import { classifyInstrumentForImport } from "@/lib/instrument-audio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const file = form.get("file");
  if (!isFile(file) || file.size === 0) {
    return NextResponse.json({ ok: false, error: "没有收到文件" }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: `文件「${file.name}」有 ${formatBytes(file.size)}，超过单文件 9.5MB 上限，请压缩或拆分后再传。`,
      },
      { status: 413 },
    );
  }

  const field = (name: string) => String(form.get(name) ?? "").trim();
  const slug = slugify(field("slug") || field("pack"));
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return NextResponse.json({ ok: false, error: "目录 slug 只能使用小写字母、数字和连字符" }, { status: 400 });
  }

  const rawKind = field("kind");
  const kind =
    rawKind === "cover" ? "cover" : rawKind === "preview" ? "preview" : rawKind === "midi" ? "midi" : "audio";
  const originalName = field("name") || file.name;
  const ext = extOf(file.name) || extOf(originalName);
  const data = new Uint8Array(await file.arrayBuffer());

  if (kind === "cover") {
    if (!IMAGE_EXT.has(ext)) {
      return NextResponse.json({ ok: false, error: `不支持的封面格式：${file.name}` }, { status: 400 });
    }
    const coverUrl = await withImportLock(() => saveCover(slug, ext, data));
    return NextResponse.json({ ok: true, kind, coverUrl });
  }

  // 包级 MIDI 附件：浏览器已打包成 zip，只落文件，不生成采样记录
  if (kind === "midi") {
    if (ext !== ".zip") {
      return NextResponse.json({ ok: false, error: `MIDI 包必须是 zip：${file.name}` }, { status: 400 });
    }
    const fileName = `pack-midi-${slug}.zip`;
    await withImportLock(async () => {
      await fs.mkdir(MIDI_DIR, { recursive: true });
      await fs.writeFile(path.join(MIDI_DIR, fileName), data);
    });
    return NextResponse.json({
      ok: true,
      kind,
      midiUrl: `/api/imported-midi/${fileName}`,
      midiSize: data.byteLength,
    });
  }

  if (!AUDIO_EXT.has(ext)) {
    return NextResponse.json({ ok: false, error: `不支持的音频格式：${file.name}` }, { status: 400 });
  }

  // 包预览音频：只落文件、不生成采样记录，因此不占额度；地址仍由本地音频路由提供
  if (kind === "preview") {
    const fileName = `pack-preview-${slug}${ext}`;
    await withImportLock(async () => {
      await fs.mkdir(AUDIO_DIR, { recursive: true });
      await fs.writeFile(path.join(AUDIO_DIR, fileName), data);
    });
    return NextResponse.json({ ok: true, kind, previewUrl: `/api/imported-audio/${fileName}` });
  }

  const pack = field("pack") || slug;
  const genre = field("genre") || "氛围";
  const packBpm = parseBpmFromText(field("bpm"));
  const clientLength = field("length");
  const key = field("key");
  const packDescription = field("packDescription");
  const free = field("free") === "1";
  // 目录信息随上传的原始相对路径一起保留；老调用方没带时退回纯文件名
  const relativeDir = field("relativeDir") || relativeDirOf(originalName);
  const id = `imported-${slug}-${slugify(originalName)}`;
  // WAV 读头解析；MP3 用小型 WASM 解码器兜底
  const analysis = ext === ".wav" ? analyzeWav(data) : ext === ".mp3" ? await analyzeMp3(data) : null;

  let clientWaveform: number[] | null = null;
  const rawWaveform = field("waveform");
  if (rawWaveform) {
    try {
      clientWaveform = normalizeWaveform(JSON.parse(rawWaveform));
    } catch {
      clientWaveform = null;
    }
  }
  // 浏览器峰值优先，其次服务端解析 WAV；都没有就拒绝，避免入库一条没有波形的记录
  const waveform = clientWaveform ?? normalizeWaveform(analysis?.peaks);
  if (!waveform) {
    return NextResponse.json(
      {
        ok: false,
        error: `无法为「${originalName}」生成波形：浏览器没有提交有效峰值，服务端也解析不了该格式（兜底支持 WAV/MP3，若 MP3 损坏请重新导出）。请换浏览器重新上传，或转成 WAV 后重试。`,
      },
      { status: 400 },
    );
  }

  return withImportLock(async () => {
    const existing = await readImportedSamples();
    const coverUrl = (await findCoverUrl(slug)) ?? "/assets/cover-lofi.jpg";
    const fileName = `${id}${ext}`;
    await fs.mkdir(AUDIO_DIR, { recursive: true });
    await fs.writeFile(path.join(AUDIO_DIR, fileName), data);

    const title = baseName(originalName) || baseName(file.name);
    const clientLengthValue = normalizeLength(clientLength);
    let serverLength = normalizeLength(analysis?.length);
    // WAV / MP3 已由服务端解析；仍未拿到时长时再用文件头兜底
    if (!clientLengthValue && !serverLength) {
      serverLength = normalizeLength(durationFromAudioBuffer(data, ext)?.length);
    }
    const length = clientLengthValue || serverLength || "—";
    const lengthFailure =
      length === "—"
        ? { title, ext, reason: "浏览器未提交时长，服务端也无法从文件头解析" }
        : null;
    if (lengthFailure) {
      console.warn(`[admin/import-file] 未能写入时长：${title}`, lengthFailure);
    }
    // 目录 → 文件名 → 音频兜底；MP3 复用 mpg123 解出的 PCM
    const audioSource =
      ext === ".wav"
        ? data
        : ext === ".mp3" && analysis && "pcm" in analysis
          ? (analysis as { pcm?: import("@/lib/audio-features").DecodedPcm }).pcm ?? null
          : null;
    const instrumentResult = classifyInstrumentForImport(relativeDir, title, audioSource);
    const record: ImportedSample = {
      id,
      title,
      pack,
      type: /one[\s-]?shot/i.test(title) ? "单次" : "循环",
      genre,
      // 逐条从文件名解析；解析不到写 0
      bpm: parseBpmFromText(title),
      packBpm: packBpm || undefined,
      key: inferKeyFromName(title) || key,
      tags: [],
      length,
      audioUrl: `/api/imported-audio/${fileName}`,
      imageUrl: coverUrl,
      price: 5,
      downloads: "0",
      description: `${pack} · ${title}`,
      packDescription: packDescription || undefined,
      free,
      uploaded: false,
      waveform,
      instrument: instrumentResult.instrument || undefined,
      relativeDir: relativeDir || undefined,
      ...(instrumentResult.source === "audio" ? { instrumentConfidence: instrumentResult.confidence } : {}),
    };

    const index = existing.findIndex((sample) => sample.id === id);
    const next = index >= 0 ? existing.map((sample, i) => (i === index ? record : sample)) : [record, ...existing];
    await writeImportedSamples(next);
    return NextResponse.json({
      ok: true,
      kind,
      id,
      imported: 1,
      lengthFailures: lengthFailure ? [lengthFailure] : [],
      lengthFailureCount: lengthFailure ? 1 : 0,
    });
  });
}

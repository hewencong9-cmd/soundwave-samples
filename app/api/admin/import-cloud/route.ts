import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import {
  AUDIO_EXT,
  IMAGE_EXT,
  baseName,
  extOf,
  findCoverUrl,
  normalizeLength,
  relativeDirOf,
  slugify,
  withImportLock,
  writeImportedSamples,
  type ImportedSample,
} from "@/lib/import-store";
import { readSamples } from "@/lib/sample-store";
import { analyzeAudioFromUrl } from "@/lib/audio-peaks";
import { readAudioDurationFromUrl } from "@/lib/audio-duration";
import { normalizeWaveform } from "@/lib/waveform";
import { inferKeyFromName } from "@/lib/sample-infer";
import { parseBpmFromText } from "@/lib/bpm";
import { applyAudioInstrumentContext, classifyInstrumentFromPath } from "@/lib/instruments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 单批登记要并发校验 / 解析几十个 WAV，显式放宽函数超时（网关仍可能更早中断） */
export const maxDuration = 300;

const ENV_ID = (process.env.NEXT_PUBLIC_CLOUDBASE_ENV ?? "").toLowerCase();

/** HEAD 校验并发数：500 个文件串行会跑几分钟，并发 10 路后只需十几秒 */
const VERIFY_CONCURRENCY = 10;
/** 服务端解析 WAV 的并发数：每个文件要整份下载，限制并发避免带宽和内存峰值 */
const ANALYZE_CONCURRENCY = 4;

const AUDIO_TYPES: Record<string, string[]> = {
  ".wav": ["audio/wav", "audio/x-wav", "audio/wave"],
  ".mp3": ["audio/mpeg", "audio/mp3"],
  ".ogg": ["audio/ogg", "application/ogg"],
  ".flac": ["audio/flac", "audio/x-flac"],
};

const IMAGE_TYPES: Record<string, string[]> = {
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".webp": ["image/webp"],
};

/** 包级 MIDI 附件：浏览器已打包成 zip，云存储可能返回 zip 或通用二进制类型 */
const MIDI_TYPES: Record<string, string[]> = {
  ".zip": ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
};

interface IncomingFile {
  fileID: string;
  /** 上传时的相对路径（目录 + 文件名），用于按目录判定大类 */
  name?: string;
  size?: number;
  waveform?: unknown;
  /** 浏览器读到的时长 m:ss；服务端会用 WAV 头兜底 */
  length?: string;
}

interface CloudLocation {
  url: string;
  fileName: string;
}

/** fileID 形如 cloud://<环境ID>.<存储桶>/samples/audio/<slug>/<文件名> */
function locate(
  fileID: string,
  kind: "audio" | "covers" | "previews" | "midi",
  slug: string,
): CloudLocation | null {
  const match = /^cloud:\/\/([^/]+)\/(.+)$/.exec(fileID.trim());
  if (!match) return null;
  const authority = match[1];
  const rawPath = match[2];
  const dot = authority.indexOf(".");
  if (dot <= 0) return null;
  const env = authority.slice(0, dot).toLowerCase();
  if (ENV_ID && env !== ENV_ID) return null;
  const bucket = authority.slice(dot + 1);
  if (!bucket) return null;

  const segments = rawPath.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null;
  const prefix = `samples/${kind}/${slug}/`;
  if (!rawPath.startsWith(prefix)) return null;
  const fileName = segments[segments.length - 1] ?? "";
  if (!fileName) return null;

  const encodedPath = segments.map((segment) => encodeURIComponent(segment)).join("/");
  return { url: `https://${bucket}.tcb.qcloud.la/${encodedPath}`, fileName };
}

async function verifyObject(
  location: CloudLocation,
  ext: string,
  declaredSize: number,
  kind: "audio" | "covers" | "previews" | "midi",
) {
  const expected =
    kind === "covers" ? IMAGE_TYPES[ext] : kind === "midi" ? MIDI_TYPES[ext] : AUDIO_TYPES[ext];
  if (!expected) return { ok: false as const, error: `不支持的文件类型：${ext}` };

  let response: Response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    response = await fetch(location.url, { method: "HEAD", cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
  } catch {
    return { ok: false as const, error: `无法访问云端对象：${location.fileName}` };
  }

  if (!response.ok) {
    return {
      ok: false as const,
      error: `云端对象不可访问（HTTP ${response.status}）：${location.fileName}。请确认存储规则已设置为公开读取。`,
    };
  }

  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!expected.includes(contentType)) {
    return {
      ok: false as const,
      error: `云端对象类型不符：${location.fileName} 实际为 ${contentType || "未知"}，期望 ${expected[0]}。`,
    };
  }

  const rawLength = response.headers.get("content-length");
  const length = Number(rawLength);
  if (!rawLength || !Number.isFinite(length) || length <= 0) {
    return { ok: false as const, error: `无法读取云端对象大小：${location.fileName}` };
  }
  if (declaredSize > 0 && Math.abs(length - declaredSize) > 1) {
    return {
      ok: false as const,
      error: `云端对象大小与声明不一致：${location.fileName}（云端 ${length} 字节，声明 ${declaredSize} 字节）。`,
    };
  }

  return { ok: true as const, size: length };
}

/** 并发受限的 map：保持结果顺序，避免一次性打出几百个请求 */
async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), Math.max(1, items.length)) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

function buildRecord(
  sample: Omit<ImportedSample, "id" | "title" | "type" | "length" | "description" | "bpm">,
  id: string,
  title: string,
  length: string,
): ImportedSample {
  return {
    ...sample,
    id,
    title,
    type: /one[\s-]?shot/i.test(title) ? "单次" : "循环",
    // 逐条从文件名解析；解析不到就写 0，绝不用包级 BPM 填充
    bpm: parseBpmFromText(title),
    length,
    description: `${sample.pack} · ${title}`,
  };
}

export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }
  if (!ENV_ID) {
    return NextResponse.json(
      { ok: false, error: "存储未就绪：服务端缺少 NEXT_PUBLIC_CLOUDBASE_ENV，请用分批上传兜底。" },
      { status: 503 },
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "无法读取提交内容" }, { status: 400 });
  }

  const slug = slugify(String(payload.slug ?? ""));
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return NextResponse.json({ ok: false, error: "目录 slug 只能使用小写字母、数字和连字符" }, { status: 400 });
  }

  const files = Array.isArray(payload.files) ? (payload.files as IncomingFile[]) : [];
  const incomingCover = payload.cover && typeof payload.cover === "object" ? (payload.cover as IncomingFile) : null;
  const incomingPreview =
    payload.preview && typeof payload.preview === "object" ? (payload.preview as IncomingFile) : null;
  const incomingMidi =
    payload.midi && typeof payload.midi === "object" ? (payload.midi as IncomingFile) : null;
  if (files.length === 0 && !incomingPreview && !incomingMidi) {
    return NextResponse.json({ ok: false, error: "没有收到已上传的文件清单" }, { status: 400 });
  }
  if (files.length > 500) {
    return NextResponse.json({ ok: false, error: "一次最多登记 500 个文件" }, { status: 400 });
  }

  const pack = String(payload.pack ?? "").trim() || slug;
  const genre = String(payload.genre ?? "").trim() || "氛围";
  const packBpm = parseBpmFromText(String(payload.bpm ?? ""));
  const packDescription = String(payload.packDescription ?? "").trim();
  const free = Boolean(payload.free);

  // 先并发校验云端对象，全部通过后再写入，避免半套数据
  // 500 个文件逐个 HEAD + 解析会跑几分钟，超过网关单请求时限（返回 request_timeout），
  // 所以这里先做路径 / 格式的同步校验，再用并发受限的批量 HEAD 和 WAV 解析。
  const pending: Array<{
    title: string;
    relativeDir: string;
    location: CloudLocation;
    ext: string;
    size: number;
    waveform: unknown;
    length: string;
  }> = [];
  for (const item of files) {
    const location = locate(String(item.fileID ?? ""), "audio", slug);
    if (!location) {
      return NextResponse.json(
        { ok: false, error: `文件路径不符合规范：${item.name ?? "未知文件"}，应为 samples/audio/${slug}/<文件名>。` },
        { status: 400 },
      );
    }
    const ext = extOf(location.fileName);
    if (!AUDIO_EXT.has(ext)) {
      return NextResponse.json({ ok: false, error: `不支持的音频格式：${location.fileName}` }, { status: 400 });
    }
    pending.push({
      title: baseName(String(item.name ?? location.fileName)) || baseName(location.fileName),
      // 云端路径保持扁平，目录信息只随清单记录保存
      relativeDir: relativeDirOf(String(item.name ?? "")),
      location,
      ext,
      size: Number(item.size ?? 0),
      waveform: item.waveform,
      length: String(item.length ?? ""),
    });
  }

  const checks = await mapWithConcurrency(pending, VERIFY_CONCURRENCY, (target) =>
    verifyObject(target.location, target.ext, target.size, "audio"),
  );
  const failedCheck = checks.find((check) => !check.ok);
  if (failedCheck && !failedCheck.ok) {
    return NextResponse.json({ ok: false, error: failedCheck.error }, { status: 400 });
  }

  const verified: Array<{
    title: string;
    relativeDir: string;
    url: string;
    waveform: number[];
    length: string;
    instrument?: string;
    instrumentConfidence?: number;
  }> = [];
  // 服务端取回音频：既能补齐浏览器没算出的峰值，也能从 WAV 头读取真实时长；
  // 分类先按相对目录定大类、同大类内用文件名细分，文件名没有明确乐器名时再用音频特征兜底。
  const lengthFailures: Array<{ title: string; ext: string; url: string; reason: string }> = [];
  const analyzed = await mapWithConcurrency(pending, ANALYZE_CONCURRENCY, async (target) => {
    const pathInstrument = classifyInstrumentFromPath(target.relativeDir, target.title);
    // WAV / MP3 都能在服务端兜底解析；其它格式依赖浏览器峰值
    const analysis =
      target.ext === ".wav" || target.ext === ".mp3"
        ? await analyzeAudioFromUrl(target.location.url, target.title, { needKey: false })
        : null;
    // 浏览器提交的峰值优先；没有或格式不对时用服务端解析结果
    const waveform = normalizeWaveform(target.waveform) ?? analysis?.waveform ?? null;
    if (!waveform) {
      return {
        ok: false as const,
        error: `无法为「${target.title}」生成波形：请求里没有有效峰值，服务端也解析不了该文件（服务端兜底支持 WAV/MP3，若 MP3 损坏请重新导出）。请换浏览器重新上传，或改用 WAV。`,
      };
    }
    const audioInstrument = analysis?.audioInstrument;
    // 音频兜底受上下文约束：鼓循环目录里的 Guitar 不采纳，按 Drums 处理
    const audioLabel = applyAudioInstrumentContext(
      audioInstrument?.instrument ?? "",
      target.relativeDir,
      target.title,
    );
    const instrument = pathInstrument || audioLabel || "";
    const clientLength = normalizeLength(target.length);
    let serverLength = normalizeLength(analysis?.length);
    let lengthError = "";
    // 非 WAV（以及 WAV 解析失败）用 Range 读取音频头补时长；只读头部，不整份下载
    if (!clientLength && !serverLength) {
      const probe = await readAudioDurationFromUrl(target.location.url, { timeoutMs: 15000, attempts: 3 });
      serverLength = normalizeLength(probe.duration?.length);
      if (!serverLength) lengthError = probe.error || "无法解析时长";
    }
    const length = clientLength || serverLength || "—";
    if (length === "—") {
      lengthFailures.push({
        title: target.title,
        ext: target.ext,
        url: target.location.url,
        reason: lengthError || "浏览器未提交时长，服务端也无法解析",
      });
    }
    return {
      ok: true as const,
      entry: {
        title: target.title,
        relativeDir: target.relativeDir,
        url: target.location.url,
        waveform,
        // 浏览器读到的时长优先；否则用音频头兜底
        length,
        // 文件名里没有明确的英文乐器名时留空，不写占位值
        instrument: instrument || undefined,
        // 仅记录音频直接给出的标签（目录 / 文件名分类、上下文改判都不写置信度）
        instrumentConfidence:
          !pathInstrument && audioInstrument?.instrument && audioLabel === audioInstrument.instrument
            ? audioInstrument.confidence
            : undefined,
      },
    };
  });
  for (const outcome of analyzed) {
    if (!outcome.ok) return NextResponse.json({ ok: false, error: outcome.error }, { status: 400 });
    verified.push(outcome.entry);
  }
  if (lengthFailures.length > 0) {
    console.warn(`[admin/import-cloud] ${lengthFailures.length} 条采样未能写入时长`, lengthFailures.slice(0, 10));
  }

  let coverUrl: string | null = null;
  if (incomingCover) {
    const location = locate(String(incomingCover.fileID ?? ""), "covers", slug);
    if (!location) {
      return NextResponse.json(
        { ok: false, error: `封面路径不符合规范，应为 samples/covers/${slug}/<文件名>。` },
        { status: 400 },
      );
    }
    const ext = extOf(location.fileName);
    if (!IMAGE_EXT.has(ext)) {
      return NextResponse.json({ ok: false, error: `不支持的封面格式：${location.fileName}` }, { status: 400 });
    }
    const result = await verifyObject(location, ext, Number(incomingCover.size ?? 0), "covers");
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    coverUrl = location.url;
  }

  // 包预览音频：只挂包级地址，不进入采样清单，也不占下载额度
  let previewUrl: string | null = null;
  let previewName = "";
  if (incomingPreview) {
    const location = locate(String(incomingPreview.fileID ?? ""), "previews", slug);
    if (!location) {
      return NextResponse.json(
        { ok: false, error: `预览音频路径不符合规范，应为 samples/previews/${slug}/<文件名>。` },
        { status: 400 },
      );
    }
    const ext = extOf(location.fileName);
    if (!AUDIO_EXT.has(ext)) {
      return NextResponse.json({ ok: false, error: `不支持的预览音频格式：${location.fileName}` }, { status: 400 });
    }
    const result = await verifyObject(location, ext, Number(incomingPreview.size ?? 0), "previews");
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    previewUrl = location.url;
    previewName = baseName(String(incomingPreview.name ?? location.fileName)) || baseName(location.fileName);
  }

  // 包级 MIDI 附件：浏览器已把 .mid / .midi 打包成 zip，只挂包级地址，不进入采样清单
  let midiUrl: string | null = null;
  let midiName = "";
  let midiSize = 0;
  if (incomingMidi) {
    const location = locate(String(incomingMidi.fileID ?? ""), "midi", slug);
    if (!location) {
      return NextResponse.json(
        { ok: false, error: `MIDI 包路径不符合规范，应为 samples/midi/${slug}/<文件名>.zip。` },
        { status: 400 },
      );
    }
    const ext = extOf(location.fileName);
    if (!MIDI_TYPES[ext]) {
      return NextResponse.json(
        { ok: false, error: `不支持的 MIDI 包格式：${location.fileName}（仅支持 zip）` },
        { status: 400 },
      );
    }
    const declared = Number(incomingMidi.size ?? 0);
    const result = await verifyObject(location, ext, declared, "midi");
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    midiUrl = location.url;
    midiName =
      (String(incomingMidi.name ?? location.fileName).split("/").pop() || location.fileName).trim();
    midiSize = declared > 0 ? declared : result.size;
  }

  return withImportLock(async () => {
    const existing = await readSamples();
    const usedUrls = new Set(existing.map((sample) => sample.audioUrl));
    const usedIds = new Set(existing.map((sample) => sample.id));
    const fallbackCover = (await findCoverUrl(slug)) ?? "/assets/cover-lofi.jpg";
    const imageUrl = coverUrl ?? fallbackCover;
    const created: ImportedSample[] = [];
    let skipped = 0;

    for (const item of verified) {
      if (usedUrls.has(item.url)) {
        skipped += 1;
        continue;
      }
      const base = slugify(item.title);
      let id = `imported-${slug}-${base}`;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `imported-${slug}-${base}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(id);
      usedUrls.add(item.url);

      created.push(
        buildRecord(
          {
            pack,
            genre,
            packBpm: packBpm || undefined,
            key: inferKeyFromName(item.title),
            tags: [],
            audioUrl: item.url,
            imageUrl,
            price: 5,
            downloads: "0",
            free,
            uploaded: false,
            packDescription: packDescription || undefined,
            waveform: item.waveform,
            instrument: item.instrument,
            instrumentConfidence: item.instrumentConfidence,
            relativeDir: item.relativeDir || undefined,
          },
          id,
          item.title,
          item.length,
        ),
      );
    }

    // 包级介绍 / 预览写到该包所有记录上（包括已有记录），便于重复上传时更新
    const next = [...created, ...existing].map((sample) => {
      if (sample.pack !== pack) return sample;
      const patched: ImportedSample = { ...sample };
      // 明确带了封面时写回该包所有记录，避免分批导入时后几批仍是回退封面
      if (coverUrl) patched.imageUrl = imageUrl;
      if (packDescription) patched.packDescription = packDescription;
      if (packBpm) patched.packBpm = packBpm;
      if (previewUrl) {
        patched.packPreviewUrl = previewUrl;
        patched.packPreviewName = previewName || undefined;
      }
      if (midiUrl) {
        patched.packMidiUrl = midiUrl;
        patched.packMidiName = midiName || undefined;
        patched.packMidiSize = midiSize || undefined;
      }
      return patched;
    });
    if (
      created.length > 0 ||
      ((coverUrl || previewUrl || midiUrl) && next.some((sample) => sample.pack === pack))
    ) {
      // 本地开发时磁盘可写，顺手同步一份；线上容器只读，写入失败不影响结果
      await writeImportedSamples(next).catch(() => undefined);
    }

    return NextResponse.json({
      ok: true,
      imported: created.length,
      skipped,
      pack,
      slug,
      cover: imageUrl,
      previewUrl,
      previewName,
      midiUrl,
      midiName,
      midiSize,
      ids: created.map((sample) => sample.id),
      // 清单由浏览器写回云存储（带匿名上传权限）；服务端只负责解析和去重
      manifest: next,
      lengthFailures,
      lengthFailureCount: lengthFailures.length,
    });
  });
}

/** 撤销刚登记的记录（配合前端删除云端文件），用于清理误传/测试数据 */
export async function DELETE(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  let payload: { ids?: unknown };
  try {
    payload = (await request.json()) as { ids?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "无法读取提交内容" }, { status: 400 });
  }

  const ids = Array.isArray(payload.ids) ? payload.ids.filter((item): item is string => typeof item === "string") : [];
  if (ids.length === 0) {
    return NextResponse.json({ ok: false, error: "没有指定要撤销的记录" }, { status: 400 });
  }

  return withImportLock(async () => {
    const existing = await readSamples();
    const target = new Set(ids);
    const next = existing.filter((sample) => !target.has(sample.id));
    const removed = existing.length - next.length;
    if (removed > 0) {
      await writeImportedSamples(next).catch(() => undefined);
    }
    return NextResponse.json({ ok: true, removed, manifest: next });
  });
}

export async function GET() {
  return NextResponse.json({ ready: Boolean(ENV_ID), env: ENV_ID ? "configured" : "missing" });
}

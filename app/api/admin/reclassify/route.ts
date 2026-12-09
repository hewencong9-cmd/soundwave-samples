import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { fetchManifest, MANIFEST_CLOUD_PATH } from "@/lib/samples-manifest";
import { uploadCloudBuffer } from "@/lib/cloudbase/server";
import {
  applyAudioInstrumentContext,
  classifyInstrumentFromPath,
  INSTRUMENT_LABELS,
} from "@/lib/instruments";
import { analyzeAudioFromUrl } from "@/lib/audio-peaks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface ManifestRow {
  title?: string;
  instrument?: string;
  instrumentConfidence?: number;
  relativeDir?: string;
  audioUrl?: string;
}

/** 简单的并发池：音频兜底要下载/解码，串行会明显拖长管理端重识别 */
async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

/**
 * 管理员专用：按「目录 → 文件名 → 音频兜底」重新识别英文乐器名并写回云端清单。
 * 默认分支与上传路径一致：目录/文件名命中不写 confidence；音频结果受鼓循环上下文约束。
 * 写之前先把当前线上清单完整备份到 samples/backups/。
 * body: { dryRun?: boolean; labels?: { id: string; instrument: string }[] }。
 * 传 labels 时按显式映射写回（只覆盖传入 id，只改 instrument）；不传则走默认分类；dryRun 只返回统计。
 */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  const manifest = await fetchManifest();
  if (!manifest) {
    return NextResponse.json({ ok: false, error: "读取云端清单失败" }, { status: 502 });
  }

  let dryRun = false;
  let explicit: Map<string, string> | null = null;
  try {
    const body = (await request.json()) as { dryRun?: unknown; labels?: unknown };
    dryRun = Boolean(body.dryRun);
    if (Array.isArray(body.labels)) {
      const allowed = new Set<string>(INSTRUMENT_LABELS);
      const map = new Map<string, string>();
      for (const raw of body.labels) {
        if (!raw || typeof raw !== "object") continue;
        const row = raw as { id?: unknown; instrument?: unknown };
        const id = typeof row.id === "string" ? row.id : "";
        const instrument = typeof row.instrument === "string" ? row.instrument : "";
        if (!id) {
          return NextResponse.json({ ok: false, error: "标签条目不完整" }, { status: 400 });
        }
        if (instrument && !allowed.has(instrument)) {
          return NextResponse.json({ ok: false, error: `非法乐器标签：${instrument}` }, { status: 400 });
        }
        map.set(id, instrument);
      }
      const known = new Set(manifest.map((sample) => sample.id));
      const unknown = [...map.keys()].filter((id) => !known.has(id));
      if (unknown.length > 0) {
        return NextResponse.json(
          { ok: false, error: "存在清单中不存在的 id", unknown: unknown.slice(0, 5), unknownCount: unknown.length },
          { status: 400 },
        );
      }
      if (map.size > 0) explicit = map;
    }
  } catch {
    dryRun = false;
  }

  const counts: Record<string, number> = {};
  let changed = 0;
  let blank = 0;
  let audioAnalyzed = 0;
  let next: typeof manifest;

  if (explicit) {
    next = manifest.map((sample) => {
      const row = sample as unknown as ManifestRow;
      if (!explicit!.has(sample.id)) return sample;
      const nextInstrument = explicit!.get(sample.id) ?? "";
      if (!nextInstrument) blank += 1;
      if ((row.instrument ?? "") !== nextInstrument) changed += 1;
      counts[nextInstrument || "Unclassified"] = (counts[nextInstrument || "Unclassified"] ?? 0) + 1;
      // 显式映射只替换 instrument，其余字段原样保留
      return { ...sample, instrument: nextInstrument };
    });
  } else {
    next = manifest.map((sample) => ({ ...sample }));
    await mapWithConcurrency(next, 4, async (sample, index) => {
      const row = sample as unknown as ManifestRow;
      const pathInstrument = classifyInstrumentFromPath(row.relativeDir, row.title) || "";
      let nextInstrument = pathInstrument;
      let nextConfidence: number | undefined;

      if (!nextInstrument && row.audioUrl) {
        audioAnalyzed += 1;
        const audio = await analyzeAudioFromUrl(row.audioUrl, row.title ?? "");
        const audioInstrument = audio?.audioInstrument?.instrument ?? "";
        if (audioInstrument) {
          const resolved = applyAudioInstrumentContext(audioInstrument, row.relativeDir, row.title);
          if (resolved) {
            nextInstrument = resolved;
            // 只有音频结果被原样采纳时才写 confidence；上下文改判不写
            if (resolved === audioInstrument) nextConfidence = audio?.audioInstrument?.confidence;
          }
        }
      }

      if ((row.instrument ?? "") !== nextInstrument) changed += 1;
      if (!nextInstrument) blank += 1;
      counts[nextInstrument || "Unclassified"] = (counts[nextInstrument || "Unclassified"] ?? 0) + 1;
      next[index] = { ...sample, instrument: nextInstrument, instrumentConfidence: nextConfidence };
    });
  }

  if (dryRun) {
    return NextResponse.json({
      ok: true,
      dryRun: true,
      mode: explicit ? "labels" : "path+audio",
      total: next.length,
      changed,
      blank,
      audioAnalyzed,
      counts,
    });
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
  const backupPath = `samples/backups/manifest.${stamp}.json`;
  const backup = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
  await uploadCloudBuffer(backupPath, backup);

  const payload = Buffer.from(JSON.stringify(next, null, 2), "utf8");
  await uploadCloudBuffer(MANIFEST_CLOUD_PATH, payload);

  return NextResponse.json({
    ok: true,
    mode: explicit ? "labels" : "path+audio",
    total: next.length,
    changed,
    blank,
    audioAnalyzed,
    counts,
    backupPath,
    manifestPath: MANIFEST_CLOUD_PATH,
  });
}

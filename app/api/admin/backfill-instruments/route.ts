import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { readSamples } from "@/lib/sample-store";
import { analyzeAudioFromUrl } from "@/lib/audio-peaks";
import {
  applyAudioInstrumentContext,
  classifyInstrumentFromPath,
  isKnownInstrument,
  isNonTonalInstrument,
} from "@/lib/instruments";
import { DEFAULT_KEY_CONFIDENCE_THRESHOLD } from "@/lib/audio-features";
import { instrumentConfidenceThreshold } from "@/lib/instrument-audio";
import { inferKeyFromName } from "@/lib/sample-infer";
import type { ImportedSample } from "@/lib/import-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface BackfillEntry {
  id: string;
  instrument?: string;
  instrumentConfidence?: number;
  key?: string;
  keyConfidence?: number;
}

/** 当前分类不是英文乐器名（例如历史中文分类）时，都需要两级重算：文件名优先，音频兜底 */
function needsClassification(sample: ImportedSample): boolean {
  if (sample.instrumentManual) return false;
  return !isKnownInstrument(sample.instrument);
}

function hasKey(sample: ImportedSample): boolean {
  return Boolean(String(sample.key ?? "").trim());
}

/** 只补空调性；手动改过的记录和鼓组/打击乐/FX 永远跳过 */
function needsKey(sample: ImportedSample): boolean {
  if (sample.keyManual) return false;
  if (hasKey(sample)) return false;
  const instrument = isKnownInstrument(sample.instrument)
    ? sample.instrument
    : classifyInstrumentFromPath(sample.relativeDir, sample.title);
  return !isNonTonalInstrument(instrument);
}

function needsWork(sample: ImportedSample): boolean {
  return needsClassification(sample) || needsKey(sample);
}

/** 文件名 / 标题里明确写出的调性；有值时优先于音频分析 */
function keyFromName(sample: ImportedSample): string {
  return inferKeyFromName(sample.title);
}

/** 阈值可调：默认 0.7，可用 SAMPLE_KEY_MIN_CONFIDENCE 覆盖（0–1） */
function keyConfidenceThreshold(): number {
  const raw = Number(process.env.SAMPLE_KEY_MIN_CONFIDENCE);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  return DEFAULT_KEY_CONFIDENCE_THRESHOLD;
}

/**
 * 给历史采样批量补乐器分类和调性。
 * 分类采用两级：文件名里的英文乐器名优先；文件名没有命中时用音频特征兜底，
 * 音频置信度低于可调门槛则留空。调性只在缺失时用文件名 / 音频分析补齐。
 * 管理员手动指定过的乐器分类不会被覆盖；调性已有的值保持不变。
 */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  let body: { ids?: unknown; force?: unknown } = {};
  try {
    body = (await request.json()) as { ids?: unknown; force?: unknown };
  } catch {
    body = {};
  }
  const requested = Array.isArray(body.ids) ? body.ids.map((item) => String(item)) : [];
  // force 用于规则升级后重算已分类记录；手动指定过的记录永远跳过
  const force = Boolean(body.force);

  const samples = await readSamples();
  const manual = new Set(samples.filter((sample) => sample.instrumentManual).map((sample) => sample.id));
  const pool = samples.filter(
    (sample) => needsClassification(sample) || needsKey(sample) || (force && !sample.instrumentManual),
  );
  const targets = requested.length > 0
    ? pool.filter((sample) => requested.includes(sample.id))
    : pool.slice(0, 6);

  const threshold = keyConfidenceThreshold();
  const entries: BackfillEntry[] = [];
  const failed: Array<{ id: string; title: string; reason: string }> = [];
  const keyStats = { filled: 0, lowConfidence: 0, nonTonal: 0 };
  const instrumentStats = { byPath: 0, byAudio: 0, lowConfidence: 0, failed: 0 };

  for (const sample of targets) {
    const pathLabel = classifyInstrumentFromPath(sample.relativeDir, sample.title);
    const classifyThis = force ? !sample.instrumentManual : needsClassification(sample);
    const keyThis = needsKey(sample);
    if (!classifyThis && !keyThis) continue;

    const entry: BackfillEntry = { id: sample.id };
    let produced = false;
    let analysisPromise: ReturnType<typeof analyzeAudioFromUrl> | null = null;
    const analysisOf = () => {
      if (!analysisPromise) analysisPromise = analyzeAudioFromUrl(sample.audioUrl, sample.title);
      return analysisPromise;
    };

    if (classifyThis) {
      if (pathLabel) {
        // 目录或文件名已明确：直接采用，不再看音频，避免被音频覆盖
        entry.instrument = pathLabel;
        instrumentStats.byPath += 1;
        produced = true;
      } else {
        // 目录和文件名都没有乐器词：用音频识别兜底，低于门槛则留空
        const analysis = await analysisOf();
        const audioInstrument = analysis?.audioInstrument;
        if (!analysis) {
          instrumentStats.failed += 1;
        } else if (audioInstrument?.instrument) {
          // 音频结果也要受鼓循环上下文约束；被上下文改判时不写音频置信度
          const instrument = applyAudioInstrumentContext(
            audioInstrument.instrument,
            sample.relativeDir,
            sample.title,
          );
          entry.instrument = instrument;
          if (instrument === audioInstrument.instrument) {
            entry.instrumentConfidence = audioInstrument.confidence;
          }
          instrumentStats.byAudio += 1;
          produced = true;
        } else {
          instrumentStats.lowConfidence += 1;
        }
      }
    }

    if (keyThis) {
      // 以当前实际生效的分类判断是否属于无调性素材
      const effectiveInstrument = entry.instrument || sample.instrument;
      const nameKey = keyFromName(sample);
      if (isNonTonalInstrument(effectiveInstrument)) {
        keyStats.nonTonal += 1;
      } else if (nameKey) {
        // 文件名能明确解析出调性时以文件名为准，不再采用音频分析结果
        entry.key = nameKey;
        entry.keyConfidence = 1;
        keyStats.filled += 1;
        produced = true;
      } else {
        const analysis = await analysisOf();
        if (!analysis) {
          failed.push({
            id: sample.id,
            title: sample.title,
            reason: "服务端无法取回或解析该文件（服务端兜底只支持 WAV）。",
          });
        } else if (!analysis.key || analysis.key.confidence < threshold) {
          keyStats.lowConfidence += 1;
        } else {
          entry.key = analysis.key.label;
          entry.keyConfidence = analysis.key.confidence;
          keyStats.filled += 1;
          produced = true;
        }
      }
    }

    if (produced) entries.push(entry);
  }

  const skippedManual = requested.filter((id) => manual.has(id));
  const processed = new Set(targets.map((sample) => sample.id));
  const remaining = samples.filter((sample) => needsWork(sample) && !processed.has(sample.id)).length;
  return NextResponse.json({
    ok: true,
    entries,
    failed,
    remaining,
    skippedManual,
    keyStats,
    instrumentStats,
    minKeyConfidence: threshold,
    minInstrumentConfidence: instrumentConfidenceThreshold(),
    total: samples.length,
  });
}

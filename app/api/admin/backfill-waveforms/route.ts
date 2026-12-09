import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { readSamples } from "@/lib/sample-store";
import { computeWaveformFromUrl } from "@/lib/audio-peaks";
import { isValidWaveform } from "@/lib/waveform";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 给历史直传的采样补齐真实波形。
 * 服务端只负责算，写回云存储清单由管理员浏览器用 SDK 完成（存储规则只允许管理员 uid 写）。
 */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  let body: { ids?: unknown } = {};
  try {
    body = (await request.json()) as { ids?: unknown };
  } catch {
    body = {};
  }
  const requested = Array.isArray(body.ids) ? body.ids.map((item) => String(item)) : [];

  const samples = await readSamples();
  const missing = samples.filter((sample) => !isValidWaveform(sample.waveform));
  const targets = requested.length > 0 ? missing.filter((sample) => requested.includes(sample.id)) : missing.slice(0, 12);
  if (targets.length === 0) {
    return NextResponse.json({ ok: true, entries: [], failed: [], remaining: missing.length });
  }

  const entries: Array<{ id: string; waveform: number[] }> = [];
  const failed: Array<{ id: string; title: string; reason: string }> = [];

  for (const sample of targets) {
    const waveform = await computeWaveformFromUrl(sample.audioUrl);
    if (waveform) {
      entries.push({ id: sample.id, waveform });
    } else {
      failed.push({
        id: sample.id,
        title: sample.title,
        reason: "服务端无法解析该文件（兜底支持 WAV/MP3；若文件损坏或为其它格式，请在浏览器重新上传以由浏览器解码）。",
      });
    }
  }

  const handled = new Set(entries.map((entry) => entry.id));
  const remaining = missing.filter((sample) => !handled.has(sample.id)).length;
  return NextResponse.json({ ok: true, entries, failed, remaining });
}

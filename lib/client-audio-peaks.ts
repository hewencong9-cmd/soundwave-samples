"use client";

import { WAVEFORM_BARS, normalizeWaveform } from "@/lib/waveform";

/** 按 48 段、每段取所有声道绝对值峰值，与 lib/wav.ts 的分段和抽帧方式一致 */
function peaksFromBuffer(audio: AudioBuffer): number[] | null {
  const frames = audio.length;
  if (!frames) return null;
  const channels = Math.max(1, audio.numberOfChannels);
  const data = Array.from({ length: channels }, (_, index) => audio.getChannelData(index));
  const peaks: number[] = [];

  for (let bar = 0; bar < WAVEFORM_BARS; bar += 1) {
    const start = Math.floor((bar / WAVEFORM_BARS) * frames);
    const end = Math.max(start + 1, Math.floor(((bar + 1) / WAVEFORM_BARS) * frames));
    const stride = Math.max(1, Math.floor((end - start) / 240));
    let peak = 0;
    for (let frame = start; frame < end; frame += stride) {
      for (let channel = 0; channel < channels; channel += 1) {
        const value = Math.abs(data[channel][frame] ?? 0);
        if (value > peak) peak = value;
      }
    }
    peaks.push(Math.max(6, Math.round(peak * 100)));
  }

  return normalizeWaveform(peaks);
}

/** 读取音频时长（秒）；用 <audio> 元数据，失败或超时返回 0 */
export function readAudioDuration(file: File): Promise<number> {
  if (typeof window === "undefined") return Promise.resolve(0);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) && value > 0 ? value : 0);
    };
    const timer = setTimeout(() => finish(0), 8000);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

/** 浏览器解码音频（Web Audio）并计算峰值；解码失败返回 null */
export async function computeWaveformFromFile(file: File): Promise<number[] | null> {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;

  let context: AudioContext | null = null;
  try {
    context = new Ctor();
    const bytes = await file.arrayBuffer();
    const decoded = await context.decodeAudioData(bytes);
    return peaksFromBuffer(decoded);
  } catch {
    return null;
  } finally {
    if (context) void context.close().catch(() => undefined);
  }
}

import { analyzeWav } from "@/lib/wav";
import { analyzeMp3 } from "@/lib/mp3";
import { normalizeWaveform } from "@/lib/waveform";
import { computeChroma, decodeWavPcm, detectKey } from "@/lib/audio-features";
import { classifyInstrumentFromName, isNonTonalInstrument } from "@/lib/instruments";
import { classifyAudioInstrumentFromPcm, type AudioInstrumentResult } from "@/lib/instrument-audio";
import http from "node:http";
import https from "node:https";
import type { KeyResult } from "@/lib/audio-features";

const MAX_BYTES = 40 * 1024 * 1024;

export interface RemoteAudioAnalysis {
  waveform: number[];
  /** 从音频头 / 解码结果读出的真实时长；解析失败时为 null */
  length: string | null;
  /** chroma 与调性匹配结果；是否采用（鼓组/打击乐/FX 跳过）由调用方决定 */
  key: KeyResult | null;
  /** 文件名未命中且音频可解码时的音频识别兜底结果；文件名已命中或无法解码时为 null */
  audioInstrument: AudioInstrumentResult | null;
}

/** 按文件头和扩展名判断格式，避免把 MP3 交给 WAV 解析器 */
function sniffFormat(buffer: Uint8Array, url: string): "wav" | "mp3" | null {
  if (
    buffer.length >= 12 &&
    String.fromCharCode(buffer[0], buffer[1], buffer[2], buffer[3]) === "RIFF" &&
    String.fromCharCode(buffer[8], buffer[9], buffer[10], buffer[11]) === "WAVE"
  ) {
    return "wav";
  }
  if (buffer.length >= 3 && buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) return "mp3"; // ID3
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "mp3"; // MPEG 帧同步
  const path = url.split("?")[0].toLowerCase();
  if (path.endsWith(".wav")) return "wav";
  if (path.endsWith(".mp3")) return "mp3";
  return null;
}

/**
 * 用 Node 原生 http(s) 下载，并禁用连接复用。
 * 线上函数访问自己的 CloudBase CDN 时，undici fetch 可能复用到已被 CDN 关闭的
 * keep-alive 连接，表现为响应头 200 后读 body 抛 "terminated"；每次新建连接可绕开。
 *
 * 使用 Range 只读前 MAX_BYTES：超大 WAV 也能拿到开头 PCM 做乐器识别，
 * 不再因为整份文件超过上限而完全放弃分析。
 */
function downloadViaNode(url: string, redirects = 0): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const client = parsed.protocol === "http:" ? http : https;
    const request = client.get(
      parsed,
      {
        agent: false,
        headers: {
          accept: "*/*",
          "accept-encoding": "identity",
          range: `bytes=0-${MAX_BYTES - 1}`,
          "user-agent": "soundwave-waveform/1.0",
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location && redirects < 3) {
          response.resume();
          downloadViaNode(new URL(location, parsed).toString(), redirects + 1).then(resolve, reject);
          return;
        }
        if (status !== 200 && status !== 206) {
          response.resume();
          reject(new Error(`HTTP ${status}`));
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        let settled = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          if (error) reject(error);
          else resolve(new Uint8Array(Buffer.concat(chunks)));
        };

        response.on("data", (chunk: Buffer) => {
          const remaining = MAX_BYTES - size;
          if (remaining <= 0) {
            request.destroy();
            finish();
            return;
          }
          if (chunk.length > remaining) {
            chunks.push(chunk.subarray(0, remaining));
            size = MAX_BYTES;
            request.destroy();
            finish();
            return;
          }
          size += chunk.length;
          chunks.push(chunk);
        });
        response.on("end", () => finish());
        response.on("aborted", () => finish());
        response.on("error", (error) => finish(error));
      }
    );
    request.setTimeout(20000, () => request.destroy(new Error("下载超时")));
    request.on("error", (error) => reject(error));
  });
}

async function downloadAudioBytes(url: string): Promise<Uint8Array | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const buffer = await downloadViaNode(url);
      if (buffer.byteLength > 0) return buffer;
      return null;
    } catch {
      if (attempt === 2) return null;
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
  return null;
}

export interface AnalyzeAudioOptions {
  /** 登记时只需要波形/时长/乐器，不需要调性；跳过 chroma 可避免长 WAV 的 CPU 超时 */
  needKey?: boolean;
}

/**
 * 服务端兜底：从云存储取回音频，一次算出真实波形、调性与音频乐器识别。
 * WAV 额外做调性识别；WAV/MP3 都用 PCM 做音频乐器识别，MP3 暂不做调性。
 * 乐器分类先看文件名；文件名没有英文乐器名时，用音频特征兜底。
 */
export async function analyzeAudioFromUrl(
  url: string,
  title = "",
  options: AnalyzeAudioOptions = {},
): Promise<RemoteAudioAnalysis | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const needKey = options.needKey !== false;
  // 下面的解析步骤都可能抛错，统一交给调用方作为「解析失败」处理
  try {
    const buffer = await downloadAudioBytes(url);
    if (!buffer) return null;

    const format = sniffFormat(buffer, url);
    if (format === "mp3") {
      const analysis = await analyzeMp3(buffer);
      const waveform = normalizeWaveform(analysis?.peaks);
      if (!analysis || !waveform) return null;
      const nameInstrument = classifyInstrumentFromName(title);
      const audioInstrument =
        nameInstrument || !analysis.pcm ? null : classifyAudioInstrumentFromPcm(analysis.pcm);
      return { waveform, length: analysis.length, key: null, audioInstrument };
    }
    if (format !== "wav") return null;

    const analysis = analyzeWav(buffer);
    const waveform = normalizeWaveform(analysis?.peaks);
    if (!waveform) return null;

    const pcm = decodeWavPcm(buffer);
    const nameInstrument = classifyInstrumentFromName(title);
    if (!pcm) return { waveform, length: analysis?.length ?? null, key: null, audioInstrument: null };
    const audioInstrument = nameInstrument ? null : classifyAudioInstrumentFromPcm(pcm);
    // 文件名或音频兜底已经明确是鼓组、打击乐、FX 时，不再做调性识别
    const effectiveInstrument = nameInstrument || audioInstrument?.instrument || "";
    const key =
      needKey && !isNonTonalInstrument(effectiveInstrument) ? detectKey(computeChroma(pcm)) : null;
    return { waveform, length: analysis?.length ?? null, key, audioInstrument };
  } catch {
    return null;
  }
}

/** 兼容旧调用：只取波形 */
export async function computeWaveformFromUrl(url: string): Promise<number[] | null> {
  return (await analyzeAudioFromUrl(url))?.waveform ?? null;
}

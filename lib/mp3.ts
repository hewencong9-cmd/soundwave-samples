import { MPEGDecoder } from "mpg123-decoder";
import { formatLength } from "@/lib/wav";
import { WAVEFORM_BARS } from "@/lib/waveform";
import { MAX_ANALYSIS_SECONDS, type DecodedPcm } from "@/lib/audio-features";

export interface Mp3Analysis {
  length: string;
  peaks: number[];
  /** 前 27 秒的单声道 PCM，供乐器音频兜底复用；解码失败时为空 */
  pcm?: DecodedPcm;
}

/** 每次交给解码器的字节数：分块解码，避免整首 PCM 一次性驻留内存 */
const DECODE_CHUNK_BYTES = 512 * 1024;
/** 先按 10ms 一格记录峰值，解码完再聚合到页面用的 48 段 */
const BUCKET_SECONDS = 0.01;

/**
 * 服务端 MP3 兜底：用 mpg123 的 WASM 解码器得到 PCM，再按与 WAV 相同的 48 段格式取峰值。
 * 文件损坏、不是 MP3 或解不出任何采样时返回 null，由调用方给出明确错误。
 */
export async function analyzeMp3(data: Uint8Array): Promise<Mp3Analysis | null> {
  if (data.byteLength < 128) return null;

  const decoder = new MPEGDecoder();
  try {
    await decoder.ready;

    const buckets: number[] = [];
    let elapsedSeconds = 0;
    let sampleRate = 0;
    let decodedSamples = 0;
    let pcmSamples: Float32Array | null = null;
    let pcmWritten = 0;

    for (let offset = 0; offset < data.byteLength; offset += DECODE_CHUNK_BYTES) {
      const chunk = data.subarray(offset, Math.min(data.byteLength, offset + DECODE_CHUNK_BYTES));
      const result = decoder.decode(chunk);
      const rate = result.sampleRate || sampleRate;
      const frames = result.samplesDecoded;
      if (!rate || frames <= 0) continue;

      sampleRate = rate;
      const channelData = result.channelData;
      const channels = channelData.length;

      if (!pcmSamples) {
        pcmSamples = new Float32Array(Math.floor(rate * MAX_ANALYSIS_SECONDS));
      }

      // 本块内第 i 帧对应的全局时间 = elapsedSeconds + i / rate
      for (let i = 0; i < frames; i += 1) {
        const bucket = Math.floor((elapsedSeconds + i / rate) / BUCKET_SECONDS);
        let peak = 0;
        let mono = 0;
        for (let channel = 0; channel < channels; channel += 1) {
          const sample = channelData[channel][i] ?? 0;
          mono += sample;
          const value = Math.abs(sample);
          if (value > peak) peak = value;
        }
        if (peak > (buckets[bucket] ?? 0)) buckets[bucket] = peak;
        if (pcmWritten < pcmSamples.length) {
          pcmSamples[pcmWritten] = channels > 0 ? mono / channels : 0;
          pcmWritten += 1;
        }
      }

      elapsedSeconds += frames / rate;
      decodedSamples += frames;
    }

    if (decodedSamples <= 0 || elapsedSeconds <= 0) return null;

    const peaks = new Array<number>(WAVEFORM_BARS).fill(6);
    const bucketCount = buckets.length;
    for (let bar = 0; bar < WAVEFORM_BARS; bar += 1) {
      const start = Math.floor((bar / WAVEFORM_BARS) * bucketCount);
      const end = Math.max(start + 1, Math.floor(((bar + 1) / WAVEFORM_BARS) * bucketCount));
      let peak = 0;
      for (let index = start; index < end && index < bucketCount; index += 1) {
        const value = buckets[index] ?? 0;
        if (value > peak) peak = value;
      }
      // MP3 解码后的浮点样本可能略大于 1，统一夹到 0–100
      peaks[bar] = Math.max(6, Math.min(100, Math.round(peak * 100)));
    }

    const pcm: DecodedPcm | undefined =
      pcmSamples && pcmWritten > 0
        ? {
            sampleRate,
            channels: 1,
            duration: elapsedSeconds,
            samples: pcmSamples.subarray(0, pcmWritten),
          }
        : undefined;

    return { length: formatLength(elapsedSeconds), peaks, pcm };
  } catch {
    return null;
  } finally {
    try {
      decoder.free();
    } catch {
      // 解码器初始化失败时 free 可能抛错，忽略即可
    }
  }
}

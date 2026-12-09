import { formatLength } from "@/lib/wav";

export type DurationBasis = "wav-data" | "wav-total" | "mp3-xing" | "mp3-cbr";

export interface AudioDuration {
  seconds: number;
  length: string;
  basis: DurationBasis;
  bytesRead: number;
}

export interface AudioDurationProbe {
  duration: AudioDuration | null;
  error: string | null;
  status: number | null;
  bytesRead: number;
}

const WAV_RANGE_STEPS = [64 * 1024, 256 * 1024, 1024 * 1024];
const MP3_RANGE_BYTES = 1024 * 1024;
const MAX_DURATION_SECONDS = 2 * 60 * 60;

const MP3_BITRATES: Record<string, number[]> = {
  "1": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MP3_SAMPLE_RATES: Record<string, number[]> = {
  "1": [44100, 48000, 32000],
  "2": [22050, 24000, 16000],
  "2.5": [11025, 12000, 8000],
};

function readAscii(data: Uint8Array, offset: number, length: number): string {
  if (offset + length > data.length) return "";
  let value = "";
  for (let i = 0; i < length; i += 1) value += String.fromCharCode(data[offset + i]);
  return value;
}

function u32(data: Uint8Array, offset: number): number {
  return (
    (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0
  );
}

function u32be(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0
  );
}

function toDuration(seconds: number, basis: DurationBasis, bytesRead: number): AudioDuration | null {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_DURATION_SECONDS) return null;
  const length = formatLength(seconds);
  if (length === "—") return null;
  return { seconds, length, basis, bytesRead };
}

function findWavLength(data: Uint8Array, totalBytes: number): AudioDuration | null {
  if (data.length < 44 || readAscii(data, 0, 4) !== "RIFF" || readAscii(data, 8, 4) !== "WAVE") {
    return null;
  }

  let byteRate = 0;
  let dataOffset = 0;
  let dataSize = 0;
  let position = 12;

  while (position + 8 <= data.length) {
    const id = readAscii(data, position, 4);
    const size = u32(data, position + 4);
    const body = position + 8;
    if (id === "fmt " && body + 16 <= data.length) {
      byteRate = u32(data, body + 8);
    } else if (id === "data") {
      dataOffset = body;
      dataSize = size;
      break;
    }
    const next = body + size + (size % 2);
    if (next <= position) break;
    position = next;
  }

  if (!byteRate || !dataOffset) return null;
  if (dataSize > 0 && dataSize !== 0xffffffff) {
    return toDuration(dataSize / byteRate, "wav-data", data.length);
  }
  if (totalBytes > dataOffset) {
    return toDuration((totalBytes - dataOffset) / byteRate, "wav-total", data.length);
  }
  return null;
}

function findMp3Length(data: Uint8Array, totalBytes: number): AudioDuration | null {
  let position = 0;
  let audioStart = 0;
  if (readAscii(data, 0, 3) === "ID3" && data.length >= 10) {
    const size =
      ((data[6] & 0x7f) << 21) |
      ((data[7] & 0x7f) << 14) |
      ((data[8] & 0x7f) << 7) |
      (data[9] & 0x7f);
    audioStart = 10 + size;
    position = audioStart;
  }

  const scanEnd = Math.min(data.length - 4, position + 256 * 1024);
  for (; position <= scanEnd; position += 1) {
    if (data[position] !== 0xff || (data[position + 1] & 0xe0) !== 0xe0) continue;
    const b1 = data[position + 1];
    const b2 = data[position + 2];
    const b3 = data[position + 3];
    const versionBits = (b1 >> 3) & 3;
    const layerBits = (b1 >> 1) & 3;
    const bitrateIndex = (b2 >> 4) & 15;
    const sampleRateIndex = (b2 >> 2) & 3;
    if (versionBits === 1 || layerBits !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
      continue;
    }
    const version = versionBits === 3 ? "1" : versionBits === 2 ? "2" : "2.5";
    const bitrate = MP3_BITRATES[version === "1" ? "1" : "2"][bitrateIndex] * 1000;
    const sampleRate = MP3_SAMPLE_RATES[version][sampleRateIndex];
    if (!bitrate || !sampleRate) continue;

    const channelMode = (b3 >> 6) & 3;
    const sideInfo = version === "1" ? (channelMode === 3 ? 17 : 32) : channelMode === 3 ? 9 : 17;
    const xingOffset = position + 4 + sideInfo;
    let frameCount = 0;
    if (xingOffset + 12 <= data.length) {
      const tag = readAscii(data, xingOffset, 4);
      if (tag === "Xing" || tag === "Info") {
        const flags = u32be(data, xingOffset + 4);
        if (flags & 1) {
          frameCount = u32be(data, xingOffset + 8);
        }
      }
    }

    const samplesPerFrame = version === "1" ? 1152 : 576;
    if (frameCount > 0) {
      return toDuration((frameCount * samplesPerFrame) / sampleRate, "mp3-xing", data.length);
    }

    // 没有 Xing 头时按 CBR 估算；先确认前几帧码率一致，避免把 VBR 算错。
    let cursor = position;
    let firstBitrate = 0;
    let framesChecked = 0;
    while (cursor + 4 <= data.length && framesChecked < 5) {
      if (data[cursor] !== 0xff || (data[cursor + 1] & 0xe0) !== 0xe0) break;
      const frameB1 = data[cursor + 1];
      const frameB2 = data[cursor + 2];
      const frameVersionBits = (frameB1 >> 3) & 3;
      const frameLayerBits = (frameB1 >> 1) & 3;
      const frameBitrateIndex = (frameB2 >> 4) & 15;
      const frameSampleRateIndex = (frameB2 >> 2) & 3;
      if (
        frameVersionBits === 1 ||
        frameLayerBits !== 1 ||
        frameBitrateIndex === 0 ||
        frameBitrateIndex === 15 ||
        frameSampleRateIndex === 3
      ) {
        break;
      }
      const frameVersion = frameVersionBits === 3 ? "1" : frameVersionBits === 2 ? "2" : "2.5";
      const frameBitrate = MP3_BITRATES[frameVersion === "1" ? "1" : "2"][frameBitrateIndex] * 1000;
      const frameSampleRate = MP3_SAMPLE_RATES[frameVersion][frameSampleRateIndex];
      if (!firstBitrate) firstBitrate = frameBitrate;
      if (frameBitrate !== firstBitrate) return null;
      const padding = (frameB2 >> 1) & 1;
      const frameLength =
        Math.floor((frameVersion === "1" ? 144 : 72) * frameBitrate / frameSampleRate) + padding;
      if (frameLength <= 0) break;
      cursor += frameLength;
      framesChecked += 1;
    }
    if (totalBytes <= audioStart) return null;
    return toDuration(((totalBytes - audioStart) * 8) / bitrate, "mp3-cbr", data.length);
  }

  return null;
}

/** 从完整文件内容解析时长；WAV 和 MP3 支持，其它格式返回 null。 */
export function durationFromAudioBuffer(
  data: Uint8Array,
  ext: string,
  totalBytes = data.length,
): AudioDuration | null {
  if (ext === ".wav") return findWavLength(data, totalBytes);
  if (ext === ".mp3") return findMp3Length(data, totalBytes);
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchRange(
  url: string,
  endInclusive: number,
  timeoutMs: number,
  attempts: number,
): Promise<{ data: Uint8Array | null; totalBytes: number; status: number | null; error: string | null }> {
  let lastError = "请求失败";
  let lastStatus: number | null = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        headers: { Range: `bytes=0-${endInclusive}` },
        signal: controller.signal,
        cache: "no-store",
      });
      lastStatus = response.status;
      if (response.status !== 206 && response.status !== 200) {
        lastError = `HTTP ${response.status}`;
        if (response.status === 404 || response.status === 403) break;
        throw new Error(lastError);
      }
      const contentRange = response.headers.get("content-range") || "";
      const rangeTotal = Number(contentRange.split("/")[1] || 0);
      const contentLength = Number(response.headers.get("content-length") || 0);
      const totalBytes = rangeTotal || (response.status === 200 ? contentLength : 0);
      // 服务端忽略 Range 时避免把整首大文件读进内存
      if (response.status === 200 && contentLength > endInclusive + 1) {
        throw new Error("服务端未返回 Range 响应");
      }
      const data = new Uint8Array(await response.arrayBuffer());
      return { data, totalBytes: totalBytes || data.length, status: response.status, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lastError = message === "This operation was aborted" ? "请求超时" : message;
      if (attempt < attempts - 1) await sleep(250 * 2 ** attempt + Math.floor(Math.random() * 200));
    } finally {
      clearTimeout(timer);
    }
  }
  return { data: null, totalBytes: 0, status: lastStatus, error: lastError };
}

/** 从云端音频按 Range 读取头部并解析时长；WAV 自适应 64KB→1MB，MP3 读前 1MB。 */
export async function readAudioDurationFromUrl(
  url: string,
  options: { timeoutMs?: number; attempts?: number } = {},
): Promise<AudioDurationProbe> {
  const timeoutMs = options.timeoutMs ?? 15000;
  const attempts = options.attempts ?? 3;
  const path = url.split("?")[0].toLowerCase();
  const ext = path.endsWith(".wav") ? ".wav" : path.endsWith(".mp3") ? ".mp3" : "";
  if (!ext) {
    return { duration: null, error: "不支持的音频格式（仅支持 WAV/MP3）", status: null, bytesRead: 0 };
  }

  const steps = ext === ".wav" ? WAV_RANGE_STEPS : [MP3_RANGE_BYTES];
  let lastError = "无法解析音频头";
  let lastStatus: number | null = null;
  let bytesRead = 0;

  for (const step of steps) {
    const result = await fetchRange(url, step - 1, timeoutMs, attempts);
    if (result.data) {
      bytesRead += result.data.length;
      const duration = durationFromAudioBuffer(result.data, ext, result.totalBytes);
      if (duration) return { duration, error: null, status: result.status, bytesRead };
      lastError = "音频头中没有可用的时长信息";
    } else {
      lastError = result.error || lastError;
    }
    lastStatus = result.status ?? lastStatus;
    if (lastStatus === 404 || lastStatus === 403) break;
  }

  return { duration: null, error: lastError, status: lastStatus, bytesRead };
}

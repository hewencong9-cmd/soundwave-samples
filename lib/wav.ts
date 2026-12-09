export interface WavAnalysis {
  length: string;
  peaks: number[];
}

function readAscii(data: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...data.slice(offset, offset + length));
}

function u16(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function u32(data: Uint8Array, offset: number): number {
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
}

export function formatLength(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const total = Math.max(1, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** 读取 WAV 头，返回真实时长和 48 段波形峰值；非 WAV 返回 null。 */
export function analyzeWav(data: Uint8Array): WavAnalysis | null {
  if (data.length < 44 || readAscii(data, 0, 4) !== "RIFF" || readAscii(data, 8, 4) !== "WAVE") return null;

  let channels = 1;
  let bits = 16;
  let sampleRate = 44100;
  let byteRate = 0;
  let dataOffset = 0;
  let dataSize = 0;
  let position = 12;

  while (position + 8 <= data.length) {
    const id = readAscii(data, position, 4);
    const size = u32(data, position + 4);
    const body = position + 8;
    if (id === "fmt " && body + 16 <= data.length) {
      channels = u16(data, body + 2) || 1;
      sampleRate = u32(data, body + 4) || 44100;
      byteRate = u32(data, body + 8);
      bits = u16(data, body + 14) || 16;
    } else if (id === "data") {
      dataOffset = body;
      dataSize = Math.min(size, data.length - body);
      break;
    }
    position = body + size + (size % 2);
  }

  if (!dataSize || !dataOffset) return null;
  if (!byteRate) byteRate = sampleRate * channels * Math.max(1, Math.floor(bits / 8));
  const bytesPerSample = Math.max(1, Math.floor(bits / 8));
  const frameSize = Math.max(1, channels * bytesPerSample);
  const totalFrames = Math.floor(dataSize / frameSize);
  const seconds = byteRate > 0 ? dataSize / byteRate : 0;
  const bars = 48;
  const peaks: number[] = [];

  for (let bar = 0; bar < bars; bar += 1) {
    const start = Math.floor((bar / bars) * totalFrames);
    const end = Math.max(start + 1, Math.floor(((bar + 1) / bars) * totalFrames));
    const stride = Math.max(1, Math.floor((end - start) / 240));
    let peak = 0;
    for (let frame = start; frame < end; frame += stride) {
      const base = dataOffset + frame * frameSize;
      // 所有声道一起取峰值，避免右声道为主的素材算出空波形
      for (let channel = 0; channel < channels; channel += 1) {
        const offset = base + channel * bytesPerSample;
        if (offset + bytesPerSample > dataOffset + dataSize) break;
        if (bits === 16) {
          const value = Math.abs((data[offset] | (data[offset + 1] << 8)) << 16 >> 16);
          peak = Math.max(peak, value / 32768);
        } else if (bits === 8) {
          peak = Math.max(peak, Math.abs(data[offset] - 128) / 128);
        } else if (bits === 24) {
          const value = Math.abs((data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16)) << 8 >> 8);
          peak = Math.max(peak, value / 8388608);
        } else if (bits === 32) {
          const value = new DataView(data.buffer, data.byteOffset + offset, 4).getFloat32(0, true);
          peak = Math.max(peak, Math.min(1, Math.abs(value)));
        }
      }
    }
    peaks.push(Math.max(6, Math.round(peak * 100)));
  }

  return { length: formatLength(seconds), peaks };
}

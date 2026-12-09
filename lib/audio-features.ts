/**
 * 音频特征与调性分析：从 WAV 的 PCM 里提取特征，再按规则打分。
 * 只依赖标准 DataView，服务端与本地脚本都能直接运行。
 * 乐器分类先按文件名识别；文件名未命中时用这里的音频分类兜底，低于置信度门槛则留空。
 */

/** 旧音频分类器内部标签，与展示用的文件名分类相互独立 */
type AudioInstrumentLabel =
  | "Drums"
  | "Percussion"
  | "Bass"
  | "Synth"
  | "Guitar"
  | "Vocal"
  | "FX"
  | "Other";

export const MAX_ANALYSIS_SECONDS = 27;
const MIN_CONFIDENCE = 0.44;

/** 调性自动补齐的默认置信度阈值；调用方可用 SAMPLE_KEY_MIN_CONFIDENCE 覆盖 */
export const DEFAULT_KEY_CONFIDENCE_THRESHOLD = 0.7;

/** 皮尔逊相关度到 0–1 置信度的保守映射：0.45 以下视为噪声 */
const KEY_CORRELATION_FLOOR = 0.45;
const KEY_CORRELATION_RANGE = 0.5;

const PITCH_CLASS_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Krumhansl-Schmuckler 大小调音级轮廓，下标 0 为主音 */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface DecodedPcm {
  sampleRate: number;
  channels: number;
  /** 全曲时长（秒），不受分析窗口截断影响 */
  duration: number;
  /** 双声道混成单声道后的样本，最多保留前 27 秒 */
  samples: Float32Array;
}

export interface AudioFeatures {
  duration: number;
  sampleRate: number;
  rms: number;
  peak: number;
  crest: number;
  zcr: number;
  centroid: number;
  rolloff: number;
  flatness: number;
  bandLow: number;
  bandLowMid: number;
  bandMid: number;
  bandHighMid: number;
  bandHigh: number;
  onsetRate: number;
  transientSharpness: number;
  sustain: number;
  temporalVariation: number;
  centroidVariation: number;
  pitchMedian: number;
  pitchConfidence: number;
  pitchStability: number;
  voicedRatio: number;
}

export interface KeyResult {
  /** 与文件名推断保持一致的展示格式，例如「C 大调」「A 小调」 */
  label: string;
  tonic: string;
  mode: "major" | "minor";
  /** 0–1，由模板相关度换算；低于阈值时调用方应留空 */
  confidence: number;
  /** 最佳模板的皮尔逊相关度，便于排查与调参 */
  correlation: number;
}

export interface InstrumentResult {
  label: AudioInstrumentLabel;
  confidence: number;
  note?: string;
  scores: Partial<Record<AudioInstrumentLabel, number>>;
  features: AudioFeatures;
}

function readAscii(data: Uint8Array, offset: number, length: number): string {
  let text = "";
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(data[offset + index] ?? 0);
  return text;
}

function u16(data: Uint8Array, offset: number): number {
  return (data[offset] ?? 0) | ((data[offset + 1] ?? 0) << 8);
}

function u32(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] ?? 0) |
      ((data[offset + 1] ?? 0) << 8) |
      ((data[offset + 2] ?? 0) << 16) |
      ((data[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/** 解析 WAV 头并把所有声道混成单声道 PCM；非 WAV 或格式不支持时返回 null。 */
export function decodeWavPcm(data: Uint8Array): DecodedPcm | null {
  if (data.length < 44 || readAscii(data, 0, 4) !== "RIFF" || readAscii(data, 8, 4) !== "WAVE") return null;

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let format = 1;
  let channels = 1;
  let sampleRate = 44100;
  let bits = 16;
  let byteRate = 0;
  let dataOffset = 0;
  let dataSize = 0;
  let position = 12;

  while (position + 8 <= data.length) {
    const id = readAscii(data, position, 4);
    const size = u32(data, position + 4);
    const body = position + 8;
    if (id === "fmt " && body + 16 <= data.length) {
      format = u16(data, body);
      channels = u16(data, body + 2) || 1;
      sampleRate = u32(data, body + 4) || 44100;
      byteRate = u32(data, body + 8);
      bits = u16(data, body + 14) || 16;
      if (format === 0xfffe && body + 26 <= data.length) format = u16(data, body + 24);
    } else if (id === "data") {
      dataOffset = body;
      dataSize = Math.min(size, data.length - body);
      break;
    }
    const next = body + size + (size % 2);
    if (next <= position) break;
    position = next;
  }

  if (!dataOffset || !dataSize) return null;
  if (!byteRate) byteRate = sampleRate * channels * Math.max(1, Math.floor(bits / 8));
  const bytesPerSample = Math.max(1, Math.floor(bits / 8));
  if (![8, 16, 24, 32].includes(bits)) return null;
  if (format !== 1 && format !== 3) return null;

  const frameSize = Math.max(1, channels * bytesPerSample);
  const totalFrames = Math.floor(dataSize / frameSize);
  if (totalFrames <= 0) return null;
  const duration = byteRate > 0 ? dataSize / byteRate : totalFrames / sampleRate;
  const limit = Math.min(totalFrames, Math.floor(sampleRate * MAX_ANALYSIS_SECONDS));
  const samples = new Float32Array(limit);

  const readSample = (offset: number): number => {
    if (format === 3) {
      return view.getFloat32(offset, true);
    }
    if (bits === 8) return ((data[offset] ?? 128) - 128) / 128;
    if (bits === 16) return view.getInt16(offset, true) / 32768;
    if (bits === 24) {
      const raw = (data[offset] ?? 0) | ((data[offset + 1] ?? 0) << 8) | ((data[offset + 2] ?? 0) << 16);
      const signed = raw & 0x800000 ? raw - 0x1000000 : raw;
      return signed / 8388608;
    }
    return view.getInt32(offset, true) / 2147483648;
  };

  for (let frame = 0; frame < limit; frame += 1) {
    const base = dataOffset + frame * frameSize;
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      sum += readSample(base + channel * bytesPerSample);
    }
    samples[frame] = sum / channels;
  }

  return { sampleRate, channels, duration, samples };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function mean(values: number[]): number {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

function standardDeviation(values: number[], average: number): number {
  if (values.length <= 1) return 0;
  const variance = values.reduce((total, value) => total + (value - average) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/** 原地 FFT（迭代版 radix-2） */
function fft(re: Float64Array, im: Float64Array): void {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i += 1) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const reTmp = re[i];
      re[i] = re[j];
      re[j] = reTmp;
      const imTmp = im[i];
      im[i] = im[j];
      im[j] = imTmp;
    }
  }

  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let start = 0; start < size; start += length) {
      let curRe = 1;
      let curIm = 0;
      const half = length >> 1;
      for (let offset = 0; offset < half; offset += 1) {
        const leftRe = re[start + offset];
        const leftIm = im[start + offset];
        const rightIndex = start + offset + half;
        const vRe = re[rightIndex] * curRe - im[rightIndex] * curIm;
        const vIm = re[rightIndex] * curIm + im[rightIndex] * curRe;
        re[start + offset] = leftRe + vRe;
        im[start + offset] = leftIm + vIm;
        re[rightIndex] = leftRe - vRe;
        im[rightIndex] = leftIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function decimate(samples: Float32Array, factor: number): Float32Array {
  if (factor <= 1) return samples;
  const output = new Float32Array(Math.floor(samples.length / factor));
  for (let index = 0; index < output.length; index += 1) {
    let sum = 0;
    const base = index * factor;
    for (let offset = 0; offset < factor; offset += 1) sum += samples[base + offset] ?? 0;
    output[index] = sum / factor;
  }
  return output;
}

interface PitchInfo {
  median: number;
  confidence: number;
  stability: number;
  voicedRatio: number;
}

/** 自相关估计基频：只有相关性足够高的帧才算“有声高”，避免把噪声当音高。 */
function estimatePitch(samples: Float32Array, sampleRate: number): PitchInfo {
  const factor = Math.max(1, Math.round(sampleRate / 11025));
  const data = decimate(samples, factor);
  const rate = sampleRate / factor;
  const frameSize = 1024;
  const hop = 512;
  if (data.length < frameSize) return { median: 0, confidence: 0, stability: 0, voicedRatio: 0 };

  const totalFrames = Math.floor((data.length - frameSize) / hop) + 1;
  const step = Math.max(1, Math.ceil(totalFrames / 150));
  let peak = 0;
  for (let index = 0; index < data.length; index += 1) {
    const value = Math.abs(data[index]);
    if (value > peak) peak = value;
  }
  const gate = peak * 0.06;
  const minLag = Math.max(2, Math.floor(rate / 1000));
  const maxLag = Math.min(frameSize - 2, Math.floor(rate / 45));
  const pitches: number[] = [];
  let analysed = 0;
  let correlations = 0;

  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += step) {
    const start = frameIndex * hop;
    let rms = 0;
    for (let offset = 0; offset < frameSize; offset += 1) {
      const value = data[start + offset] ?? 0;
      rms += value * value;
    }
    rms = Math.sqrt(rms / frameSize);
    if (rms < gate) continue;
    analysed += 1;

    let bestLag = 0;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag += 1) {
      let xy = 0;
      let xx = 0;
      let yy = 0;
      const count = frameSize - lag;
      for (let offset = 0; offset < count; offset += 2) {
        const a = data[start + offset] ?? 0;
        const b = data[start + offset + lag] ?? 0;
        xy += a * b;
        xx += a * a;
        yy += b * b;
      }
      const denominator = Math.sqrt(xx * yy);
      const corr = denominator > 0 ? xy / denominator : 0;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }

    if (bestCorr >= 0.45 && bestLag > 0) {
      const frequency = rate / bestLag;
      if (frequency >= 45 && frequency <= 1000) {
        pitches.push(frequency);
        correlations += bestCorr;
      }
    }
  }

  if (pitches.length === 0) {
    return { median: 0, confidence: 0, stability: 0, voicedRatio: 0 };
  }

  const sorted = [...pitches].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const midi = pitches.map((frequency) => 69 + 12 * Math.log2(frequency / 440));
  const midiMean = mean(midi);
  const deviation = standardDeviation(midi, midiMean);
  return {
    median,
    confidence: clamp01(correlations / pitches.length),
    stability: clamp01(1 - deviation / 4.5),
    voicedRatio: analysed > 0 ? clamp01(pitches.length / analysed) : 0,
  };
}

export function extractFeatures(pcm: DecodedPcm): AudioFeatures {
  const { samples, sampleRate, duration } = pcm;
  const frameSize = sampleRate >= 32000 ? 1024 : 512;
  const totalFrames = Math.max(1, Math.floor((samples.length - frameSize) / (frameSize / 2)) + 1);
  let hop = frameSize / 2;
  const maxFrames = 900;
  if (totalFrames > maxFrames) hop = Math.max(hop, Math.ceil((samples.length - frameSize) / maxFrames));

  const window = new Float64Array(frameSize);
  for (let index = 0; index < frameSize; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (frameSize - 1));
  }
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  const binCount = frameSize / 2;

  const envelope: number[] = [];
  const centroids: number[] = [];
  const flatnesses: number[] = [];
  const zcrs: number[] = [];
  const bandEnergy = { low: 0, lowMid: 0, mid: 0, highMid: 0, high: 0 };
  let rolloffAccum = 0;
  let rolloffWeight = 0;

  let peak = 0;
  let squareSum = 0;
  let sampleCount = 0;

  for (let frameIndex = 0; ; frameIndex += 1) {
    const start = Math.floor(frameIndex * hop);
    if (start + frameSize > samples.length) break;

    let frameSquares = 0;
    let zeroCrossings = 0;
    let previous = samples[start];
    for (let offset = 0; offset < frameSize; offset += 1) {
      const value = samples[start + offset] ?? 0;
      frameSquares += value * value;
      if (offset > 0 && ((value >= 0) !== (previous >= 0))) zeroCrossings += 1;
      previous = value;
    }
    const rms = Math.sqrt(frameSquares / frameSize);
    envelope.push(rms);
    zcrs.push(zeroCrossings / frameSize);

    for (let offset = 0; offset < frameSize; offset += 1) {
      re[offset] = (samples[start + offset] ?? 0) * window[offset];
      im[offset] = 0;
    }
    fft(re, im);

    let magnitudeSum = 0;
    let powerSum = 0;
    let logPowerSum = 0;
    let centroidWeighted = 0;
    const powers = new Float64Array(binCount);
    for (let bin = 1; bin < binCount; bin += 1) {
      const magnitude = Math.hypot(re[bin], im[bin]);
      const power = magnitude * magnitude;
      powers[bin] = power;
      magnitudeSum += magnitude;
      powerSum += power;
      logPowerSum += Math.log(power + 1e-12);
      const frequency = (bin * sampleRate) / frameSize;
      centroidWeighted += frequency * magnitude;

      if (frequency < 150) bandEnergy.low += power;
      else if (frequency < 500) bandEnergy.lowMid += power;
      else if (frequency < 2000) bandEnergy.mid += power;
      else if (frequency < 6000) bandEnergy.highMid += power;
      else bandEnergy.high += power;
    }

    const arithmetic = powerSum / Math.max(1, binCount - 1);
    const geometric = Math.exp(logPowerSum / Math.max(1, binCount - 1));
    flatnesses.push(clamp01(arithmetic > 0 ? geometric / arithmetic : 0));

    if (magnitudeSum > 0) {
      centroids.push(centroidWeighted / magnitudeSum);
      let cumulative = 0;
      let rolloff = 0;
      for (let bin = 1; bin < binCount; bin += 1) {
        cumulative += Math.hypot(re[bin], im[bin]);
        if (cumulative >= magnitudeSum * 0.85) {
          rolloff = (bin * sampleRate) / frameSize;
          break;
        }
      }
      rolloffAccum += rolloff * frameSquares;
      rolloffWeight += frameSquares;
    }

    for (let offset = 0; offset < frameSize; offset += 1) {
      const value = samples[start + offset] ?? 0;
      const absolute = Math.abs(value);
      if (absolute > peak) peak = absolute;
      squareSum += value * value;
      sampleCount += 1;
    }
  }

  const active = envelope.length > 0 ? envelope : [0];
  const maxEnvelope = Math.max(...active, 1e-9);
  const averageEnvelope = mean(active);

  let onsets = 0;
  let transientSum = 0;
  for (let index = 0; index < active.length; index += 1) {
    const previous = index > 0 ? active[index - 1] : 0;
    transientSum += Math.max(0, active[index] - previous);
    const windowStart = Math.max(0, index - 8);
    const localMean = mean(active.slice(windowStart, index).concat([previous]));
    if (index > 0 && active[index] > maxEnvelope * 0.05 && active[index] > localMean * 1.6) {
      onsets += 1;
    }
  }

  const energyTotal = bandEnergy.low + bandEnergy.lowMid + bandEnergy.mid + bandEnergy.highMid + bandEnergy.high;
  const ratio = (value: number) => (energyTotal > 0 ? value / energyTotal : 0);
  const centroidMean = mean(centroids);
  const rms = sampleCount > 0 ? Math.sqrt(squareSum / sampleCount) : 0;
  const pitch = estimatePitch(samples, sampleRate);

  return {
    duration,
    sampleRate,
    rms,
    peak: clamp01(peak),
    crest: rms > 0 ? peak / rms : 0,
    zcr: mean(zcrs),
    centroid: centroidMean,
    rolloff: rolloffWeight > 0 ? rolloffAccum / rolloffWeight : centroidMean,
    flatness: mean(flatnesses),
    bandLow: ratio(bandEnergy.low),
    bandLowMid: ratio(bandEnergy.lowMid),
    bandMid: ratio(bandEnergy.mid),
    bandHighMid: ratio(bandEnergy.highMid),
    bandHigh: ratio(bandEnergy.high),
    onsetRate: duration > 0 ? onsets / duration : 0,
    transientSharpness: maxEnvelope > 0 ? transientSum / active.length / maxEnvelope : 0,
    sustain: active.length > 0 ? active.filter((value) => value > maxEnvelope * 0.12).length / active.length : 0,
    temporalVariation: averageEnvelope > 0 ? standardDeviation(active, averageEnvelope) / averageEnvelope : 0,
    centroidVariation: centroidMean > 0 ? standardDeviation(centroids, centroidMean) / centroidMean : 0,
    pitchMedian: pitch.median,
    pitchConfidence: pitch.confidence,
    pitchStability: pitch.stability,
    voicedRatio: pitch.voicedRatio,
  };
}

/**
 * 调性识别需要比音色分类更细的低频分辨率，因此单独用大窗口 FFT 计算 chroma。
 * 只保留 70–4000Hz，并按总和归一化成 12 个音级的能量分布。
 */
export function computeChroma(pcm: DecodedPcm): number[] {
  const { samples, sampleRate } = pcm;
  const empty = new Array<number>(12).fill(0);
  if (samples.length < 1024) return empty;

  let frameSize = 2048;
  while (frameSize < 16384 && sampleRate / frameSize > 6) frameSize <<= 1;
  while (frameSize > 1024 && samples.length < frameSize) frameSize >>= 1;

  const hop = frameSize / 2;
  const totalFrames = Math.floor((samples.length - frameSize) / hop) + 1;
  if (totalFrames <= 0) return empty;
  const step = Math.max(1, Math.ceil(totalFrames / 240));

  const window = new Float64Array(frameSize);
  for (let index = 0; index < frameSize; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (frameSize - 1));
  }
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  const binCount = frameSize / 2;

  // 预先算好每个频点对应的音级，避免逐帧重复 log2
  const binClass = new Int8Array(binCount).fill(-1);
  for (let bin = 1; bin < binCount; bin += 1) {
    const frequency = (bin * sampleRate) / frameSize;
    if (frequency < 70 || frequency > 4000) continue;
    const midi = 69 + 12 * Math.log2(frequency / 440);
    binClass[bin] = ((Math.round(midi) % 12) + 12) % 12;
  }

  const chromaRaw = new Float64Array(12);
  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex += step) {
    const start = frameIndex * hop;
    for (let offset = 0; offset < frameSize; offset += 1) {
      re[offset] = (samples[start + offset] ?? 0) * window[offset];
      im[offset] = 0;
    }
    fft(re, im);
    for (let bin = 1; bin < binCount; bin += 1) {
      const pitchClass = binClass[bin];
      if (pitchClass < 0) continue;
      chromaRaw[pitchClass] += Math.hypot(re[bin], im[bin]);
    }
  }

  let total = 0;
  for (let index = 0; index < 12; index += 1) total += chromaRaw[index];
  if (!(total > 0)) return empty;
  const chroma: number[] = [];
  for (let index = 0; index < 12; index += 1) {
    chroma.push(Math.round((chromaRaw[index] / total) * 1e6) / 1e6);
  }
  return chroma;
}

/** 计算 chroma 与某个主音大小调模板的皮尔逊相关度 */
function templateCorrelation(chroma: number[], profile: number[], tonic: number): number {
  let chromaMean = 0;
  let profileMean = 0;
  for (let index = 0; index < 12; index += 1) {
    chromaMean += chroma[index];
    profileMean += profile[index];
  }
  chromaMean /= 12;
  profileMean /= 12;

  let covariance = 0;
  let chromaVariance = 0;
  let profileVariance = 0;
  for (let index = 0; index < 12; index += 1) {
    const chromaValue = chroma[index] - chromaMean;
    // profile 的下标是相对主音的音程，映射回绝对音级
    const profileValue = profile[(index - tonic + 12) % 12] - profileMean;
    covariance += chromaValue * profileValue;
    chromaVariance += chromaValue * chromaValue;
    profileVariance += profileValue * profileValue;
  }
  const denominator = Math.sqrt(chromaVariance * profileVariance);
  return denominator > 0 ? covariance / denominator : 0;
}

/** 用 24 个大小调模板匹配 chroma，取相关度最高的调；无有效能量时返回 null。 */
export function detectKey(chroma: number[]): KeyResult | null {
  if (!Array.isArray(chroma) || chroma.length < 12) return null;
  let total = 0;
  for (let index = 0; index < 12; index += 1) total += chroma[index] ?? 0;
  if (!(total > 0)) return null;
  const normalized = chroma.slice(0, 12).map((value) => (value ?? 0) / total);

  let bestCorrelation = -Infinity;
  let bestTonic = 0;
  let bestMode: "major" | "minor" = "major";
  for (let tonic = 0; tonic < 12; tonic += 1) {
    const major = templateCorrelation(normalized, MAJOR_PROFILE, tonic);
    if (major > bestCorrelation) {
      bestCorrelation = major;
      bestTonic = tonic;
      bestMode = "major";
    }
    const minor = templateCorrelation(normalized, MINOR_PROFILE, tonic);
    if (minor > bestCorrelation) {
      bestCorrelation = minor;
      bestTonic = tonic;
      bestMode = "minor";
    }
  }

  const confidence = normalizeScore((bestCorrelation - KEY_CORRELATION_FLOOR) / KEY_CORRELATION_RANGE);
  return {
    label: `${PITCH_CLASS_NAMES[bestTonic]} ${bestMode === "major" ? "大调" : "小调"}`,
    tonic: PITCH_CLASS_NAMES[bestTonic],
    mode: bestMode,
    confidence,
    correlation: Math.round(bestCorrelation * 1000) / 1000,
  };
}

function normalizeScore(value: number): number {
  return Math.round(clamp01(value) * 1000) / 1000;
}

/** 规则打分：取最高分；分差太小或整体太低时归为「未分类」。 */
export function classifyInstrument(features: AudioFeatures): InstrumentResult {
  const f = features;
  const low = f.bandLow + f.bandLowMid;
  const high = f.bandHigh + f.bandHighMid;
  const tonal = f.pitchConfidence;
  const percussive =
    clamp01((f.onsetRate - 1.4) / 3.6) * 0.5 +
    clamp01((f.crest - 5) / 9) * 0.3 +
    clamp01((f.transientSharpness - 0.01) / 0.09) * 0.2;

  const lowPercussive =
    f.crest > 9 && f.sustain < 0.5 && f.bandLow + f.bandLowMid > 0.7 && f.rms > 0.01;
  const stringLike =
    f.sustain > 0.85 &&
    f.onsetRate < 1.2 &&
    f.flatness < 0.05 &&
    f.rolloff >= 1000 &&
    f.rolloff <= 2200 &&
    f.bandMid + f.bandLowMid > 0.3;
  const keysLike =
    f.rolloff >= 1000 &&
    f.rolloff <= 2200 &&
    f.bandMid > 0.55 &&
    f.onsetRate < 2 &&
    f.sustain >= 0.3 &&
    f.sustain <= 0.75 &&
    f.crest > 7 &&
    f.flatness < 0.05;

  const drumScore =
    percussive * 0.42 +
    clamp01((f.bandLow - 0.1) / 0.35) * 0.2 +
    clamp01((f.bandHigh - 0.08) / 0.35) * 0.14 +
    clamp01((f.flatness - 0.18) / 0.45) * 0.09 +
    clamp01((f.bandHighMid + f.bandHigh - 0.3) / 0.4) * 0.12 +
    clamp01((f.flatness - 0.25) / 0.4) * 0.1 +
    (lowPercussive ? 0.4 : 0) +
    (f.flatness > 0.35 && f.bandHigh > 0.15 && f.bandLow < 0.1 && f.sustain < 0.2 ? 0.2 : 0) +
    (f.bandLow > 0.5 && f.pitchMedian > 0 && f.pitchMedian < 90 && f.sustain < 0.45 ? 0.2 : 0) +
    (f.duration < 1.5 && (f.bandHigh > 0.25 || f.flatness > 0.3) ? 0.08 : 0) +
    (1 - clamp01(tonal / 0.85)) * 0.15 -
    clamp01((f.sustain - 0.55) / 0.45) * 0.22;

  const percussionScore =
    percussive * 0.4 +
    clamp01((f.bandHighMid - 0.14) / 0.32) * 0.2 +
    clamp01((f.bandHigh - 0.16) / 0.36) * 0.18 +
    clamp01((f.flatness - 0.28) / 0.5) * 0.18 +
    clamp01((f.bandHigh - 0.28) / 0.3) * 0.12 +
    (f.bandHighMid > 0.4 && f.sustain < 0.15 ? 0.4 : 0) +
    (f.duration < 1.5 && f.bandHigh + f.bandHighMid > 0.3 ? 0.06 : 0) -
    clamp01((f.bandLow - 0.2) / 0.35) * 0.2 -
    clamp01((f.sustain - 0.6) / 0.4) * 0.15;

  const bassScore =
    (clamp01((f.bandLow + f.bandLowMid * 0.4 - 0.32) / 0.45) * 0.4 +
      tonal * 0.28 +
      f.pitchStability * 0.12 +
      (1 - f.flatness) * 0.08 +
      clamp01((f.pitchMedian >= 30 && f.pitchMedian <= 260 ? 1 : 0)) * 0.12) *
    (1 - clamp01((f.onsetRate - 2.6) / 4) * 0.35) *
    (1 - clamp01((f.crest - 8) / 10) * 0.2) *
    (1 - (stringLike ? 0.5 : 0)) *
    (0.1 + clamp01((f.sustain - 0.2) / 0.5) * 0.9);

  const synthScore =
    (clamp01((tonal - 0.25) / 0.65) * 0.4 +
      (1 - f.flatness) * 0.15 +
      f.pitchStability * 0.2 +
      clamp01((f.sustain - 0.12) / 0.7) * 0.15 +
      clamp01((f.sustain - 0.5) / 0.5) * 0.1 +
      clamp01((1.5 - f.onsetRate) / 1.5) * 0.1 +
      clamp01((f.rolloff - 5000) / 6000) * 0.1 +
      (keysLike ? 0.2 : 0) +
      clamp01((f.bandMid + f.bandHighMid - 0.22) / 0.5) * 0.1 -
      clamp01((f.bandLow - 0.38) / 0.4) * 0.25) *
    (1 - clamp01((f.flatness - 0.28) / 0.4) * 0.6) *
    (1 - clamp01((f.onsetRate - 2.5) / 5) * 0.25) *
    (1 - (stringLike ? 0.35 : 0));

  const guitarScore =
    (clamp01((tonal - 0.2) / 0.7) * 0.28 +
      clamp01((f.onsetRate - 0.8) / 5) * 0.3 +
      (1 - f.flatness) * 0.1 +
      clamp01((f.centroid - 220) / 1800) * 0.1 +
      (1 - f.pitchStability) * 0.1 +
      clamp01((f.bandMid + f.bandHighMid - 0.22) / 0.5) * 0.12 +
      clamp01((3200 - f.rolloff) / 1500) * 0.18 +
      (stringLike ? 0.45 : 0) -
      clamp01((f.bandLow - 0.42) / 0.4) * 0.25 -
      clamp01((f.sustain - 0.78) / 0.22) * 0.2) *
    (1 - clamp01((f.flatness - 0.3) / 0.4) * 0.5) *
    (1 - clamp01((f.rolloff - 3500) / 4000) * 0.4) *
    (1 - (f.sustain < 0.65 && f.bandLow > 0.15 ? clamp01((f.bandLow + f.bandLowMid - 0.75) / 0.2) * 0.5 : 0));

  const vocalScore =
    (clamp01((tonal - 0.3) / 0.6) * 0.3 +
      clamp01((f.bandMid - 0.18) / 0.4) * 0.2 +
      (1 - f.pitchStability) * 0.2 +
      clamp01((f.pitchMedian >= 70 && f.pitchMedian <= 450 ? 1 : 0)) * 0.15 +
      (1 - f.flatness) * 0.1 +
      clamp01((f.sustain - 0.2) / 0.6) * 0.1 +
      clamp01((f.rolloff - 3200) / 3000) * 0.2 -
      clamp01((f.onsetRate - 3.5) / 4) * 0.3 -
      clamp01((f.sustain - 0.85) / 0.15) * 0.18 -
      clamp01((1.5 - f.onsetRate) / 1.5) * 0.18) *
    (1 - clamp01((f.flatness - 0.25) / 0.4) * 0.4);

  const fxScore =
    clamp01((f.flatness - 0.4) / 0.5) * 0.42 +
    (1 - tonal) * 0.2 +
    clamp01((f.centroidVariation - 0.35) / 0.6) * 0.2 +
    clamp01((f.temporalVariation - 0.55) / 0.8) * 0.18;

  const phraseScore =
    (clamp01((f.duration - 4) / 6) * 0.28 +
      clamp01((f.onsetRate - 2) / 4) * 0.2 +
      clamp01((f.centroidVariation - 0.25) / 0.5) * 0.2 +
      clamp01((f.temporalVariation - 0.4) / 0.6) * 0.14 +
      clamp01((low + f.bandMid + high - 0.6) / 0.4) * 0.18) *
    (f.bandLow >= 0.03 && f.bandHigh >= 0.015 ? 1 : 0.25);

  const scores: Array<[AudioInstrumentLabel, number]> = [
    ["Drums", normalizeScore(drumScore)],
    ["Percussion", normalizeScore(percussionScore)],
    ["Bass", normalizeScore(bassScore)],
    ["Synth", normalizeScore(synthScore)],
    ["Guitar", normalizeScore(guitarScore)],
    ["Vocal", normalizeScore(vocalScore)],
    ["FX", normalizeScore(fxScore)],
    ["Other", normalizeScore(phraseScore)],
  ];
  scores.sort((a, b) => b[1] - a[1]);

  const [topLabel, topScore] = scores[0];
  const secondScore = scores[1]?.[1] ?? 0;
  const marginPenalty = Math.max(0, topScore - secondScore - 0.08) * 0.35;
  const confidence = normalizeScore(topScore - marginPenalty);

  if (confidence < MIN_CONFIDENCE) {
    return {
      label: "Other",
      confidence,
      note: "自动分析置信度不足，未归入具体乐器",
      scores: Object.fromEntries(scores),
      features: f,
    };
  }

  return {
    label: topLabel,
    confidence,
    scores: Object.fromEntries(scores),
    features: f,
  };
}

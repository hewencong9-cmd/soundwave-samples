import {
  classifyInstrument,
  decodeWavPcm,
  extractFeatures,
  type DecodedPcm,
} from "@/lib/audio-features";
import {
  applyAudioInstrumentContext,
  classifyInstrumentFromDir,
  classifyInstrumentFromName,
  resolveInstrumentWithAudio,
  type KnownInstrument,
} from "@/lib/instruments";

/** 音频兜底置信度门槛默认值；低于该值宁可留空，避免乱标 */
export const DEFAULT_INSTRUMENT_CONFIDENCE_THRESHOLD = 0.6;

/** 门槛可调：默认 0.6，可用 SAMPLE_INSTRUMENT_MIN_CONFIDENCE 覆盖（0–1） */
export function instrumentConfidenceThreshold(): number {
  const raw = Number(process.env.SAMPLE_INSTRUMENT_MIN_CONFIDENCE);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  return DEFAULT_INSTRUMENT_CONFIDENCE_THRESHOLD;
}

export interface AudioInstrumentResult {
  /** 通过门槛的 16 类英文名；低于门槛或无法映射时为空串 */
  instrument: KnownInstrument | "";
  /** 音频分类原始置信度，即使低于门槛也返回，便于统计与调参 */
  confidence: number;
  /** 旧音频分类器内部标签，便于排查 */
  label: string;
}

/** 旧音频分类器的 8 类标签映射到展示用的 16 类英文名；Other 不归类 */
const AUDIO_LABEL_TO_INSTRUMENT: Record<string, KnownInstrument> = {
  Drums: "Drums",
  Percussion: "Percussion",
  Bass: "Bass",
  Synth: "Synth",
  Guitar: "Guitar",
  Vocal: "Vocal",
  FX: "FX",
};

/** 用已解码的 PCM 做音频乐器识别，并按可调门槛决定是否输出标签 */
export function classifyAudioInstrumentFromPcm(
  pcm: DecodedPcm,
  threshold = instrumentConfidenceThreshold(),
): AudioInstrumentResult {
  const result = classifyInstrument(extractFeatures(pcm));
  const mapped = AUDIO_LABEL_TO_INSTRUMENT[result.label] ?? "";
  const accepted = Boolean(mapped) && result.confidence >= threshold;
  return {
    instrument: accepted ? mapped : "",
    confidence: result.confidence,
    label: result.label,
  };
}

/** WAV 字节直接做音频乐器识别；非 WAV 返回 null */
export function classifyAudioInstrumentFromWav(
  data: Uint8Array,
  threshold = instrumentConfidenceThreshold(),
): AudioInstrumentResult | null {
  const pcm = decodeWavPcm(data);
  return pcm ? classifyAudioInstrumentFromPcm(pcm, threshold) : null;
}

/**
 * 两级分类：文件名命中优先；未命中再用音频兜底；音频也不够可信时留空。
 * 返回 source 便于调用方决定是否写入 instrumentConfidence。
 */
export function classifyInstrumentTwoLevel(
  title: unknown,
  wavData?: Uint8Array | null,
  threshold = instrumentConfidenceThreshold(),
): { instrument: KnownInstrument | ""; confidence: number; source: "name" | "audio" | "context" | "none" } {
  const fromName = classifyInstrumentFromName(title);
  if (fromName) return { instrument: fromName, confidence: 1, source: "name" };
  if (!wavData) return { instrument: "", confidence: 0, source: "none" };
  const audio = classifyAudioInstrumentFromWav(wavData, threshold);
  if (!audio) return { instrument: "", confidence: 0, source: "none" };
  if (!audio.instrument) return { instrument: "", confidence: audio.confidence, source: "none" };
  const instrument = applyAudioInstrumentContext(audio.instrument, "", title);
  return {
    instrument,
    confidence: audio.confidence,
    source: instrument === audio.instrument ? "audio" : "context",
  };
}

/**
 * 导入时分类：目录 → 文件名 → 音频兜底，严格按优先级执行。
 * 目录命中直接返回；目录为空才看文件名；两层都为空才允许音频兜底。
 * 音频兜底支持 WAV 字节或已解码的 PCM（MP3 走后者），且受鼓循环上下文约束：
 * 鼓循环上下文里的 Guitar 不采纳，按 Drums 处理。
 */
export function classifyInstrumentForImport(
  relativeDir: unknown,
  title: unknown,
  audioSource?: Uint8Array | DecodedPcm | null,
  threshold = instrumentConfidenceThreshold(),
): { instrument: KnownInstrument | ""; confidence: number; source: "dir" | "name" | "audio" | "context" | "none" } {
  const fromDir = classifyInstrumentFromDir(relativeDir);
  if (fromDir) return { instrument: fromDir, confidence: 1, source: "dir" };
  const fromName = classifyInstrumentFromName(title);
  if (fromName) return { instrument: fromName, confidence: 1, source: "name" };
  if (!audioSource) return { instrument: "", confidence: 0, source: "none" };
  const audio =
    audioSource instanceof Uint8Array
      ? classifyAudioInstrumentFromWav(audioSource, threshold)
      : classifyAudioInstrumentFromPcm(audioSource, threshold);
  if (!audio) return resolveInstrumentWithAudio(relativeDir, title, null);
  return resolveInstrumentWithAudio(relativeDir, title, audio);
}

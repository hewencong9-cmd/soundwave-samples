/** 乐器分类标签：统一使用英文乐器名，来源是采样文件名 / 标题 */
export const INSTRUMENT_LABELS = [
  "Kick",
  "Snare",
  "HiHat",
  "Clap",
  "Percussion",
  "Drums",
  "808",
  "Bass",
  "Synth",
  "Piano",
  "Guitar",
  "Strings",
  "Brass",
  "Flute",
  "Vocal",
  "FX",
] as const;

export type KnownInstrument = (typeof INSTRUMENT_LABELS)[number];
export type InstrumentLabel = KnownInstrument | "Unclassified";

export const UNCLASSIFIED: InstrumentLabel = "Unclassified";

/** 这些分类没有稳定的调性，自动补齐时应跳过调性识别 */
export const NON_TONAL_INSTRUMENTS: readonly KnownInstrument[] = [
  "Kick",
  "Snare",
  "HiHat",
  "Clap",
  "Percussion",
  "Drums",
  "808",
];

export function isKnownInstrument(value: unknown): value is KnownInstrument {
  return typeof value === "string" && (INSTRUMENT_LABELS as readonly string[]).includes(value);
}

export function isNonTonalInstrument(value: unknown): boolean {
  return typeof value === "string" && (NON_TONAL_INSTRUMENTS as readonly string[]).includes(value);
}

/**
 * 按文件名 / 标题里的英文乐器词识别分类。
 * 先按驼峰和下划线切词，再按“具体乐器词优先于大类词”的顺序匹配；
 * Guitar/Kick/Bass 等具体词排在 Percussion/Drums 之前；识别不到返回空串，不做猜测。
 */
const INSTRUMENT_RULES: ReadonlyArray<readonly [KnownInstrument, RegExp]> = [
  ["Kick", /kick/],
  ["Snare", /snare/],
  ["HiHat", /\bhihat|\bhats?\d*\b|\bhh\d*\b|\bohh\b/],
  ["Clap", /clap/],
  ["808", /808/],
  ["Bass", /bass/],
  ["Piano", /piano|\bkeys\b|keyboard/],
  ["Guitar", /\bgtr\b|guitar|strum/],
  ["Strings", /strings?|violin|cello|viola|\bpizz\b|\bharp\b|zither/],
  ["Brass", /brass|\bhorns?\b|trumpet|\bsax\b|trombone/],
  ["Flute", /flute/],
  ["Synth", /synth|\bsyn\b|\bpads?\d*\b|pluck|\barp\d*\b|lead\d*\b|stab|\borgan\d*\b|\bbell\d*\b/],
  [
    "Percussion",
    /\bperc(ussion)?s?\b|perc|shaker|tambourin|\btoms?\b|toms|cymbal|crash|\bride\d*\b|rimshot|\brim\b|conga|bongo|djembe|cowbell|woodblock|triangle|gong|mallet|guiro/,
  ],
  ["FX", /fx|riser|impact|sweep|whoosh|noise|atmos|texture|glitch|uplifter|downlifter/],
  // 通用鼓组放最后：套件编号里的 "Kit" 必须同时有 break/beat/fill/roll 等鼓组语境才算 Drums
  [
    "Drums",
    /drum|\bkit\b(?=[\s\S]*\b(?:break|breaks|beat|beats|fill|fills|roll|rolls)\b)|(?:\b(?:break|breaks|beat|beats|fill|fills|roll|rolls)\b[\s\S]*\bkit\b)/,
  ],
];

/** 强人声标识：命中即判定 Vocal，优先于其他乐器词 */
const VOCAL_STRONG =
  /vocal|\bvox|\bvoice|ac{1,2}ap{1,2}ella|a cappella|\bchoir|\bchoral|\blyric|\blyr\d*\b|top ?line/;

/** 弱人声标识：本身不足以判定 Vocal，必须结合音频复核或其他明确乐器词 */
const VOCAL_WEAK =
  /\bharmon(y|ies|ic)\b|\bharmo\b|\bleads?\b|\bstabs?\b|\bhooks?\b|\bchops?\b|\bchopped\b|\bphrases?\b|\bverses?\b|\bstacks?\b|\bstacked\b|\bad[- ]?libs?\b/;

/** 把 Sample_Name / SampleName / Sample-Name 统一成小写分词文本 */
function normalizeTitle(title: unknown): string {
  return String(title ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ")
    .trim();
}

export function hasStrongVocalName(title: unknown): boolean {
  return VOCAL_STRONG.test(normalizeTitle(title));
}

export function hasWeakVocalName(title: unknown): boolean {
  return VOCAL_WEAK.test(normalizeTitle(title));
}

export function classifyInstrumentFromName(title: unknown): KnownInstrument | "" {
  const text = normalizeTitle(title);
  if (!text) return "";
  // 明确人声词优先；harmony/lead/stab/hook/chop 等弱词不再单独判 Vocal
  if (VOCAL_STRONG.test(text)) return "Vocal";
  for (const [label, pattern] of INSTRUMENT_RULES) {
    if (pattern.test(text)) return label;
  }
  return "";
}

/**
 * 目录名 → 大类：目录比文件名更能反映整组素材的归属，作为大类依据。
 * 顺序与文件名规则一致：更具体的类目在前。
 */
const DIR_INSTRUMENT_RULES: ReadonlyArray<readonly [KnownInstrument, RegExp]> = [
  ["808", /\b808s?\b/],
  ["Kick", /\bkicks?\b/],
  ["Snare", /\bsnares?\b/],
  ["Clap", /\bclaps?\b/],
  ["HiHat", /\bhihats?\b|\bhats?\b|\bhh\b/],
  ["Bass", /\bbass\w*\b|\bsubs?\b/],
  ["Piano", /\bpianos?\b|\bkeys\b|\bkeyboards?\b|\brhodes\b/],
  ["Guitar", /\bguitars?\b|\bgtr\b/],
  ["Strings", /\bstrings?\b|\bviolins?\b|\bcellos?\b|\bviolas?\b|\bharps?\b|\bzithers?\b/],
  ["Brass", /\bbrass\b|\bhorns?\b|\btrumpets?\b|\bsax\w*\b|\btrombones?\b/],
  ["Flute", /\bflutes?\b/],
  [
    "Vocal",
    /\bvocal\w*\b|\bvox\w*\b|\bvoices?\b|\bacapell\w*\b|\bchoir\w*\b|\bchoral\b|\blyrics?\b|\bsung\b|\bspoken\b|\badlibs?\b|\btopline\b|\blaughs?\b/,
  ],
  ["Synth", /\bsynths?\b|\bpads?\b|\bleads?\b|\barps?\b|\bplucks?\b|\bstabs?\b/],
  // 大类词放在具体乐器词之后；三者内部保持原来的 Drums > Percussion > FX 顺序
  [
    "Drums",
    /\bdrums?\b|\bbreaks?\b|\b(?:top|groove)\s*(?:drum\s*)?loops?\b/,
  ],
  [
    "Percussion",
    /\bperc(ussion)?s?\b|\bshakers?\b|\btambourin\w*\b|\bcymbals?\b|\bcrash\w*\b|\brides?\b|\btoms?\b|\bcongas?\b|\bbongos?\b|\bdjembes?\b|\bcowbells?\b|\bwoodblocks?\b|\bguiros?\b|\brimshots?\b/,
  ],
  [
    "FX",
    /\bfx\b|\bsfx\b|\brisers?\b|\bimpacts?\b|\bsweeps?\b|\bwhoosh\w*\b|\bnoise\w*\b|\batmos?\b|\bambien\w*\b|\btextures?\b|\bglitch\w*\b|\bfoley\b/,
  ],
];

/** 目录段归一化：保留 #（调性），其余符号按空格切词 */
function normalizeDirSegment(segment: unknown): string {
  return ` ${String(segment ?? "").toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim()} `;
}

/** 单个目录名 → 大类；识别不到返回空串 */
export function classifyInstrumentFromDirSegment(segment: unknown): KnownInstrument | "" {
  const text = normalizeDirSegment(segment);
  if (!text.trim()) return "";
  for (const [label, pattern] of DIR_INSTRUMENT_RULES) {
    if (pattern.test(text)) return label;
  }
  return "";
}

/**
 * 相对目录 → 大类：从最靠近文件的父目录往上找；
 * 跳过最浅一层（包根目录），避免包名里的乐器词覆盖真实分组。
 */
export function classifyInstrumentFromDir(relativeDir: unknown): KnownInstrument | "" {
  const segments = String(relativeDir ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i--) {
    if (i === 0 && segments.length > 1) break;
    const label = classifyInstrumentFromDirSegment(segments[i]);
    if (label) return label;
  }
  return "";
}

/**
 * 目录 → 文件名 → 音频兜底的三级分类入口。
 *
 * 优先级写死为：
 * 1. relativeDir 命中目录规则 → 直接返回，文件名和音频都不再参与；
 * 2. 目录为空、title 命中文件名规则 → 返回文件名结果，音频不再参与；
 * 3. 目录和文件名都为空 → 返回空串，由调用方决定是否走音频兜底。
 *
 * 前一层一旦命中就不允许被后一层覆盖（例如目录判 Drums，音频判 Guitar 也不能改成 Guitar）。
 * 没有目录信息（老数据 / 单文件选择）时等价于纯文件名判定。
 */
export function classifyInstrumentFromPath(relativeDir: unknown, title: unknown): KnownInstrument | "" {
  const fromDir = classifyInstrumentFromDir(relativeDir);
  if (fromDir) return fromDir;
  return classifyInstrumentFromName(title);
}

/** 鼓循环上下文：目录或标题里同时出现 loop(s) 与鼓/律动词 */
export function isDrumLoopContext(relativeDir: unknown, title: unknown): boolean {
  const text = `${String(relativeDir ?? "")} ${String(title ?? "")}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
  const hasLoop = /\bloops?\b/.test(text);
  const hasDrumWord = /\b(?:drum|drums|kick|snare|hihat|hat|perc|percussion|break|breaks|groove|top|full[ _/-]?drum)\b/.test(text);
  return hasLoop && hasDrumWord;
}

/**
 * 音频兜底结果受上下文约束：
 * 鼓循环目录（Top/Groove/Drum Loops 等）里的音频 Guitar 不采纳，统一按 Drums；
 * 其他上下文保留音频原始结果。
 */
export function applyAudioInstrumentContext(
  instrument: KnownInstrument | "",
  relativeDir: unknown,
  title: unknown,
): KnownInstrument | "" {
  if (instrument === "Guitar" && isDrumLoopContext(relativeDir, title)) return "Drums";
  return instrument;
}

export interface AudioInstrumentHint {
  instrument: KnownInstrument | "";
  confidence: number;
}

/**
 * 把「目录/文件名」与「音频结果」合并成最终标签，供 WAV/MP3 上传与重识别共用。
 * 目录命中 → 直接返回；目录为空再看文件名；两层都为空才采纳音频结果。
 * 音频结果是 Guitar 且上下文是鼓循环时，按 Drums 处理，并标记 source=context。
 */
export function resolveInstrumentWithAudio(
  relativeDir: unknown,
  title: unknown,
  audio: AudioInstrumentHint | null,
): {
  instrument: KnownInstrument | "";
  confidence: number;
  source: "dir" | "name" | "audio" | "context" | "none";
} {
  const fromDir = classifyInstrumentFromDir(relativeDir);
  if (fromDir) return { instrument: fromDir, confidence: 1, source: "dir" };
  const fromName = classifyInstrumentFromName(title);
  if (fromName) return { instrument: fromName, confidence: 1, source: "name" };
  if (!audio?.instrument) {
    return { instrument: "", confidence: audio?.confidence ?? 0, source: "none" };
  }
  const instrument = applyAudioInstrumentContext(audio.instrument, relativeDir, title);
  return {
    instrument,
    confidence: audio.confidence,
    source: instrument === audio.instrument ? "audio" : "context",
  };
}

/** 筛选栏展示顺序：有数据的分类按这个顺序排列 */
export function instrumentSortIndex(value: string): number {
  const index = (INSTRUMENT_LABELS as readonly string[]).indexOf(value);
  if (index >= 0) return index;
  return value === UNCLASSIFIED ? INSTRUMENT_LABELS.length : INSTRUMENT_LABELS.length + 1;
}

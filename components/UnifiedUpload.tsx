"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileArchive,
  Files,
  FolderOpen,
  ListChecks,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { getCloudbaseApp, getCloudbaseAuth } from "@/lib/cloudbase/client";
import { computeWaveformFromFile, readAudioDuration } from "@/lib/client-audio-peaks";
import { formatLength } from "@/lib/wav";
import {
  isPackNameMatch,
  isRootLevelFile,
  pickPackPreviewIndex,
} from "@/lib/preview-detect";
import { isValidWaveform } from "@/lib/waveform";
import { writeManifest } from "@/lib/client-manifest";
import { inferSampleFields, slugFromName } from "@/lib/sample-infer";
import { useAuthStore } from "@/stores/authStore";
import {
  IMAGE_EXT,
  MAX_SINGLE_BYTES,
  MIDI_EXT,
  buildMidiZip,
  extOf,
  formatShortSize,
  formatSize,
  friendlyUploadError,
  fromFileList,
  isStorageNotReady,
  pickDirectory,
  safeCloudName,
  splitEntries,
  unpackZip,
  type PickedFile,
} from "@/lib/client-files";
import { isPreviewKeyword } from "@/lib/preview-detect";
import { AdminBadge } from "@/components/AdminBadge";

type TaskKind = "audio" | "cover" | "preview" | "midi";
type TaskStatus = "pending" | "uploading" | "success" | "error" | "skipped";
type Strategy = "cloud" | "file";
type FieldKey = "pack" | "genre" | "bpm" | "free";

/** 自动识别到但用户没有选中的预览音频，不计入失败/跳过汇总 */
const UNSELECTED_PREVIEW_REASON = "未选为包预览音频";

interface Task {
  id: string;
  entry: PickedFile;
  kind: TaskKind;
  status: TaskStatus;
  progress: number;
  error?: string;
  /** 用户主动跳过后保留的失败原因，用于包结束汇总 */
  skipReason?: string;
  blocked?: boolean;
  fileID?: string;
  cloudPath?: string;
  /** 逐文件模式上传后的预览音频地址 */
  previewUrl?: string;
  /** 逐文件模式上传后的 MIDI 包地址与大小 */
  midiUrl?: string;
  midiSize?: number;
  waveform?: number[];
  /** 浏览器读到的时长 m:ss，登记时写入 length */
  length?: string;
}

type PackStatus =
  | "queued"
  | "uploading"
  | "registering"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped";

interface UploadFields {
  pack: string;
  slug: string;
  genre: string;
  bpm: string;
  free: string;
  packDescription: string;
}

interface PackJob {
  id: string;
  fields: UploadFields;
  tasks: Task[];
  status: PackStatus;
  registered: boolean;
  /** 当前选中的包预览音频任务 id；为空表示不挂预览 */
  previewTaskId?: string;
  /** 云端已随登记写入过包预览地址 */
  previewRegistered?: boolean;
  /** 云端已随登记写入过 MIDI 包地址 */
  midiRegistered?: boolean;
  /** 已登记成功的任务 id，重试时不会重复提交 */
  registeredIds: string[];
  coverRegistered: boolean;
  strategy: Strategy | "";
  message: string;
  error: string;
  notice: string;
  justRegistered: { ids: string[]; fileIDs: string[] } | null;
  /** 单条重试：只跑这一条，其余任务保持原状态 */
  retryTaskId?: string;
  /** 只重新提交登记，不再上传文件 */
  registrationOnly?: boolean;
}

interface PackControl {
  paused: boolean;
  cancelled: boolean;
  abort?: () => void;
}

const CONTENT_TYPES: Record<string, string> = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".zip": "application/zip",
};

/**
 * 线上网关实测：单个请求约 30 秒返回 504 request_timeout。
 * 前端在 26 秒主动中止，留 4 秒把错误交给拆批重试，避免浏览器一直挂到网关断开。
 */
const REGISTER_TIMEOUT_MS = 26_000;
/** 单批时间预算：给网关 30 秒留 10 秒余量，超出预算就换下一批 */
const REGISTER_BATCH_BUDGET_MS = 18_000;
/** 单批条数上限：即使都是很小的文件，也不把一批堆得过长 */
const REGISTER_MAX_BATCH_FILES = 10;
/** 估算：WAV 从云存储整份下载约 30MB/s；超过 40MB 时服务端读到上限就停 */
const ESTIMATE_WAV_MS_PER_MB = 45;
/** 估算：MP3 解码是 CPU 瓶颈，约 1.5 秒/个，随文件大小略增 */
const ESTIMATE_MP3_BASE_MS = 700;
const ESTIMATE_MP3_MS_PER_MB = 220;
const ESTIMATE_AUDIO_BASE_MS = 250;
/** 浏览器解码波形是重计算，限制并发，500 个文件也不会瞬间吃满内存 */
const WAVEFORM_CONCURRENCY = 4;

const STATUS_META: Record<PackStatus, { label: string; badge: string }> = {
  queued: { label: "排队中", badge: "bg-subtle-2 text-mid" },
  uploading: { label: "上传中", badge: "bg-accent-soft text-accent-ink" },
  registering: { label: "登记中", badge: "bg-accent-soft text-accent-ink" },
  paused: { label: "已暂停", badge: "bg-warn-soft text-warn" },
  completed: { label: "完成", badge: "bg-success-soft text-success-ink" },
  failed: { label: "失败", badge: "bg-danger-soft text-danger-strong" },
  cancelled: { label: "已取消", badge: "bg-subtle-2 text-faint" },
  skipped: { label: "已跳过", badge: "bg-subtle-2 text-faint" },
};

const ACTIVE_STATUSES: PackStatus[] = ["uploading", "registering", "paused"];
const SETTLED_STATUSES: PackStatus[] = ["completed", "failed", "cancelled", "skipped"];

interface RegisterFile {
  fileID: string;
  name: string;
  size: number;
  waveform?: number[];
  length?: string;
}

interface RegisterResult {
  ok?: boolean;
  imported?: number;
  skipped?: number;
  error?: string;
  ids?: unknown;
  manifest?: unknown;
  /** 服务端已直接把最新清单写回云存储，前端不需要再传整份清单 */
  manifestWritten?: boolean;
  lengthFailures?: unknown;
}

function contentTypeOf(entry: PickedFile): string {
  return entry.file.type || CONTENT_TYPES[extOf(entry.name)] || "application/octet-stream";
}

/** 封面放最前面：先上传封面，后续音频登记 / 逐文件入库才能带上它 */
function buildTasks(entries: PickedFile[]): Task[] {
  const { audio, cover } = splitEntries(entries);
  const picked = cover ? [cover, ...audio] : audio;
  return picked.map((entry, index) => ({
    id: `${index}-${entry.name}-${entry.file.size}-${entry.file.lastModified}`,
    entry,
    kind: IMAGE_EXT.test(entry.name) ? "cover" : isPreviewKeyword(entry.name) ? "preview" : "audio",
    status: "pending",
    progress: 0,
  }));
}

/** 估算单个文件登记耗时：WAV 主要受下载带宽影响，MP3 主要受解码 CPU 影响 */
function estimateRegisterMs(task: Task): number {
  const name = task.entry.name;
  const mb = task.entry.file.size / (1024 * 1024);
  const ext = extOf(name);
  if (ext === ".wav") {
    // 服务端最多读 40MB 就停止解析，超过部分不会继续增加耗时
    return ESTIMATE_AUDIO_BASE_MS + Math.min(mb, 40) * ESTIMATE_WAV_MS_PER_MB;
  }
  if (ext === ".mp3") {
    return ESTIMATE_MP3_BASE_MS + Math.min(mb, 10) * ESTIMATE_MP3_MS_PER_MB;
  }
  return ESTIMATE_MP3_BASE_MS + Math.min(mb, 10) * ESTIMATE_MP3_MS_PER_MB;
}

/** 按“条数上限 + 预估耗时预算”切批；批与批串行，单批失败后可以只重试这一批 */
function planRegisterBatches(tasks: Task[]): Task[][] {
  const batches: Task[][] = [];
  let current: Task[] = [];
  let estimate = 0;
  for (const task of tasks) {
    const cost = estimateRegisterMs(task);
    const overBudget =
      current.length >= REGISTER_MAX_BATCH_FILES ||
      (current.length > 0 && estimate + cost > REGISTER_BATCH_BUDGET_MS);
    if (overBudget) {
      batches.push(current);
      current = [];
      estimate = 0;
    }
    current.push(task);
    estimate += cost;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** 并发受限的遍历：用于波形解码，避免几百个文件同时解码 */
async function mapWithLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(1, limit), Math.max(1, items.length)) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

/** 云存储直传是否可用：没有 CloudBase 环境或没有登录账号时直接走逐文件上传 */
function detectStrategy(user: { id?: string } | null): Strategy {
  if (!process.env.NEXT_PUBLIC_CLOUDBASE_ENV) return "file";
  try {
    if (getCloudbaseAuth().currentUser?.uid) return "cloud";
  } catch {
    // 忽略初始化异常，按不可用处理
  }
  return user?.id && !user.id.includes("@") ? "cloud" : "file";
}

/** 直传失败是否可以自动降级：存储未就绪、权限、网络、单文件超限都算 */
function canFallback(caught: unknown): boolean {
  if (isStorageNotReady(caught)) return true;
  return caught instanceof Error && /too large|payload|size limit|413|exceed/i.test(caught.message);
}

function packStats(pack: PackJob) {
  const total = pack.tasks.length;
  const audio = pack.tasks.filter((task) => task.kind === "audio").length;
  const success = pack.tasks.filter((task) => task.status === "success").length;
  const audioSuccess = pack.tasks.filter((task) => task.kind === "audio" && task.status === "success").length;
  const failed = pack.tasks.filter((task) => task.status === "error").length;
  const skipped = pack.tasks.filter(
    (task) => task.status === "skipped" && task.skipReason !== UNSELECTED_PREVIEW_REASON,
  ).length;
  const pending = pack.tasks.filter((task) => task.status === "pending").length;
  const uploading = pack.tasks.filter((task) => task.status === "uploading").length;
  const overall =
    pack.status === "completed"
      ? 100
      : total > 0
        ? Math.round(pack.tasks.reduce((sum, task) => sum + (task.status === "success" ? 100 : task.progress), 0) / total)
        : 0;
  const unregistered = pack.tasks.filter(
    (task) =>
      task.kind === "audio" &&
      task.status === "success" &&
      task.fileID &&
      !pack.registeredIds.includes(task.id),
  );
  return { total, audio, audioSuccess, success, failed, skipped, pending, uploading, overall, unregistered };
}

/** 逐文件上传兜底：单请求只带一个文件，避开网关整包上限；registerAbort 让暂停 / 取消能中止当前请求 */
function postFile(
  task: Task,
  fields: UploadFields,
  onProgress: (percent: number) => void,
  registerAbort: (abort: (() => void) | null) => void,
): Promise<{ ok: boolean; error?: string; aborted?: boolean; previewUrl?: string; midiUrl?: string; midiSize?: number }> {
  return new Promise((resolve) => {
    const form = new FormData();
    form.append("file", task.entry.file, task.entry.file.name);
    form.append("kind", task.kind);
    form.append("name", task.entry.name);
    if (task.waveform) form.append("waveform", JSON.stringify(task.waveform));
    if (task.length) form.append("length", task.length);
    for (const [key, value] of Object.entries(fields)) form.append(key, value);

    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (result: { ok: boolean; error?: string; aborted?: boolean; previewUrl?: string; midiUrl?: string; midiSize?: number }) => {
      if (settled) return;
      settled = true;
      registerAbort(null);
      resolve(result);
    };
    registerAbort(() => {
      try {
        xhr.abort();
      } catch {
        // 忽略重复中止
      }
    });

    xhr.open("POST", "/api/admin/import-file");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      let payload: { ok?: boolean; error?: string; previewUrl?: string; midiUrl?: string; midiSize?: number; lengthFailures?: unknown } = {};
      try {
        payload = JSON.parse(xhr.responseText) as { ok?: boolean; error?: string; previewUrl?: string; midiUrl?: string; midiSize?: number; lengthFailures?: unknown };
      } catch {
        finish({ ok: false, error: `服务器返回异常（HTTP ${xhr.status}），可能是网关拦截了请求。` });
        return;
      }
      if (Array.isArray(payload.lengthFailures) && payload.lengthFailures.length > 0) {
        console.warn("[逐文件上传] 未能写入时长", payload.lengthFailures);
      }
      finish({
        ok: xhr.status >= 200 && xhr.status < 300 && Boolean(payload.ok),
        error: payload.error,
        previewUrl: payload.previewUrl,
        midiUrl: payload.midiUrl,
        midiSize: payload.midiSize,
      });
    };
    xhr.onerror = () => finish({ ok: false, error: "上传请求被中断：请确认网络正常后重试。" });
    xhr.onabort = () => finish({ ok: false, aborted: true });
    xhr.send(form);
  });
}

function ActionButton({
  children,
  onClick,
  disabled,
  tone = "default",
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "danger" | "primary";
}) {
  const classes =
    tone === "danger"
      ? "border-danger-line text-danger-strong hover:border-danger"
      : tone === "primary"
        ? "border-success bg-success text-white hover:bg-success-hover"
        : "border-success-line text-success-ink hover:border-success";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex h-7 items-center gap-1 rounded-[5px] border bg-card px-2 text-[10px] font-semibold disabled:opacity-50 ${classes}`}
    >
      {children}
    </button>
  );
}

export function UnifiedUpload() {
  const zipRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const storeUser = useAuthStore((state) => state.user);

  // 草稿：当前正在挑选、还没加入队列的一个包
  const [pack, setPack] = useState("");
  const [genre, setGenre] = useState("");
  const [bpm, setBpm] = useState("");
  const [free, setFree] = useState(false);
  const [packDescription, setPackDescription] = useState("");
  const [draftTasks, setDraftTasks] = useState<Task[]>([]);
  const [draftPreviewId, setDraftPreviewId] = useState("");
  const [draftMidi, setDraftMidi] = useState<PickedFile[]>([]);
  const [draftUseMidi, setDraftUseMidi] = useState(true);
  const [draftDecoding, setDraftDecoding] = useState(false);
  const [draftMessage, setDraftMessage] = useState("");
  const [draftError, setDraftError] = useState("");
  const touchedRef = useRef<Partial<Record<FieldKey, boolean>>>({});
  const [autoFlags, setAutoFlags] = useState<Partial<Record<FieldKey, boolean>>>({});

  // 队列：React state 负责渲染，ref 作为同步事实源，避免异步上传循环读到旧状态
  const [packs, setPacks] = useState<PackJob[]>([]);
  const packsRef = useRef<PackJob[]>([]);
  const pumpRef = useRef(false);
  const controlsRef = useRef<Map<string, PackControl>>(new Map());
  const [expandedId, setExpandedId] = useState("");
  const [pendingCancelId, setPendingCancelId] = useState("");
  const [showSkipped, setShowSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const resolvedSlug = useMemo(() => slugFromName(pack.trim()), [pack]);

  const applyPacks = (next: PackJob[]) => {
    packsRef.current = next;
    setPacks(next);
  };

  const getPack = (id: string) => packsRef.current.find((item) => item.id === id);

  const updatePack = (id: string, updater: (item: PackJob) => PackJob) => {
    applyPacks(packsRef.current.map((item) => (item.id === id ? updater(item) : item)));
  };

  const updateTask = (packId: string, taskId: string, patch: Partial<Task>) => {
    updatePack(packId, (item) => ({
      ...item,
      tasks: item.tasks.map((task) => (task.id === taskId ? { ...task, ...patch } : task)),
    }));
  };

  /** 用户手动改过的字段打标记，之后重新选文件也不会被自动值覆盖 */
  const markTouched = (field: FieldKey) => {
    touchedRef.current[field] = true;
    setAutoFlags((current) => ({ ...current, [field]: false }));
  };

  /** 选文件后按文件夹 / ZIP 名和文件名自动带出包名、slug、风格、BPM、免费标记 */
  const applyInference = (entries: PickedFile[], sourceName?: string) => {
    const inferred = inferSampleFields({ sourceName, names: entries.map((entry) => entry.name) });
    const touched = touchedRef.current;
    const flags: Partial<Record<FieldKey, boolean>> = {};
    if (!touched.pack) {
      setPack(inferred.pack);
      flags.pack = Boolean(inferred.pack);
    }
    if (!touched.bpm) {
      setBpm(inferred.bpm);
      flags.bpm = Boolean(inferred.bpm);
    }
    if (!touched.genre) {
      setGenre(inferred.genre);
      flags.genre = Boolean(inferred.genre);
    }
    if (!touched.free) {
      setFree(inferred.free);
      flags.free = inferred.free;
    }
    setAutoFlags(flags);
    return inferred;
  };

  const resetDraft = () => {
    setPack("");
    setGenre("");
    setBpm("");
    setFree(false);
    setPackDescription("");
    setDraftTasks([]);
    setDraftPreviewId("");
    setDraftMidi([]);
    setDraftUseMidi(true);
    setDraftError("");
    setAutoFlags({});
    touchedRef.current = {};
  };

  const prepare = async (entries: PickedFile[], sourceName?: string) => {
    setDraftError("");
    setDraftMessage("");
    const inferred = applyInference(entries, sourceName);
    // MIDI 源文件不进入采样任务，单独收集后在加入队列时打包成一个 zip
    const midiEntries = entries.filter((entry) => MIDI_EXT.test(entry.name));
    setDraftMidi(midiEntries);
    setDraftUseMidi(true);

    const next = buildTasks(entries);
    if (!next.some((task) => task.kind === "audio")) {
      setDraftTasks([]);
      setDraftError("没有找到音频文件（支持 wav / mp3 / ogg / flac）");
      return;
    }
    setDraftTasks(next);
    setDraftDecoding(true);
    setDraftMessage(`已选择 ${next.filter((task) => task.kind !== "cover").length} 个音频，正在识别整包预览…`);

    // 先用轻量元数据读时长，判断根目录同名 / 时长异常偏长的整包预览
    const audioLike = next.filter((task) => task.kind !== "cover");
    const durationById = new Map<string, number>();
    await mapWithLimit(audioLike, WAVEFORM_CONCURRENCY, async (task) => {
      durationById.set(task.id, await readAudioDuration(task.entry.file));
    });
    const effectivePack = (touchedRef.current.pack ? pack : inferred.pack).trim();
    // 包名可能只是从第一个文件名猜出来的（散选文件），此时不能拿它做“同名”判断
    const hasFolderContext =
      Boolean((sourceName ?? "").trim()) || entries.some((entry) => entry.name.includes("/"));
    const pickedIndex = pickPackPreviewIndex(
      audioLike.map((task) => task.entry.name),
      audioLike.map((task) => durationById.get(task.id) ?? 0),
      hasFolderContext ? effectivePack : "",
    );
    const previewTask = pickedIndex >= 0 ? audioLike[pickedIndex] : null;

    // 把浏览器读到的时长挂到每一条音频上，登记时直接写入 length
    const withLength = next.map((task) => {
      if (task.kind === "cover") return task;
      const seconds = durationById.get(task.id) ?? 0;
      return seconds > 0 ? { ...task, length: formatLength(seconds) } : task;
    });

    // 与包同名的根目录音频同样按预览处理，避免被当成普通采样入库
    const classified = withLength.map((task) => {
      if (task.kind !== "audio") return task;
      if (previewTask && task.id === previewTask.id) return { ...task, kind: "preview" as const };
      if (hasFolderContext && isRootLevelFile(task.entry.name) && isPackNameMatch(task.entry.name, effectivePack)) {
        return { ...task, kind: "preview" as const };
      }
      return task;
    });
    setDraftTasks(classified);
    setDraftPreviewId(previewTask?.id ?? classified.find((task) => task.kind === "preview")?.id ?? "");

    const audioTasks = classified.filter((task) => task.kind === "audio");
    const audioCount = audioTasks.length;
    const previewCount = classified.filter((task) => task.kind === "preview").length;
    const hasCover = classified.some((task) => task.kind === "cover");

    // 只给最终作为采样的音频解码波形；整包预览不做波形
    let done = 0;
    let missing = 0;
    await mapWithLimit(audioTasks, WAVEFORM_CONCURRENCY, async (task) => {
      const waveform = await computeWaveformFromFile(task.entry.file);
      if (waveform) {
        setDraftTasks((current) =>
          current.map((item) => (item.id === task.id ? { ...item, waveform } : item)),
        );
      } else {
        missing += 1;
      }
      done += 1;
      if (done < audioTasks.length) setDraftMessage(`正在解码波形 ${done}/${audioTasks.length}…`);
    });
    setDraftDecoding(false);
    setDraftMessage(
      missing > 0
        ? `已选择 ${audioCount} 个音频${previewCount > 0 ? ` + ${previewCount} 个包预览` : ""}${midiEntries.length > 0 ? ` + ${midiEntries.length} 个 MIDI` : ""}，其中 ${missing} 个无法在浏览器解码，登记时由服务端尝试解析。可加入队列。`
        : `已选择 ${audioCount} 个音频${previewCount > 0 ? ` + ${previewCount} 个包预览` : ""}${hasCover ? "（含 1 张封面）" : ""}${midiEntries.length > 0 ? ` + ${midiEntries.length} 个 MIDI` : ""}，波形已就绪。确认字段后点「加入队列」。`,
    );
  };

  const pickZip = async (zip: File) => {
    try {
      setDraftMessage("正在读取压缩包…");
      await prepare(await unpackZip(zip), zip.name);
    } catch {
      setDraftMessage("");
      setDraftError("ZIP 解析失败，可能是加密压缩包或 ZIP64 格式；请重新压缩成普通 ZIP。");
    }
  };

  const chooseFolder = async () => {
    try {
      const picked = await pickDirectory();
      if (!picked) {
        folderRef.current?.setAttribute("webkitdirectory", "");
        folderRef.current?.setAttribute("directory", "");
        folderRef.current?.click();
        return;
      }
      if (picked.files.length === 0) {
        setDraftError("这个文件夹里没有找到文件，请选择包含音频的文件夹");
        return;
      }
      await prepare(picked.files, picked.name);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setDraftMessage("");
      setDraftError(friendlyUploadError(caught));
    }
  };

  // ---------- 队列调度 ----------

  const pumpQueue = async () => {
    if (pumpRef.current) return;
    pumpRef.current = true;
    try {
      for (;;) {
        // 同一时间只跑一个包；暂停中的包仍占用当前位，不会自动开始下一个
        const occupied = packsRef.current.some((item) => ACTIVE_STATUSES.includes(item.status));
        if (occupied) break;
        const next = packsRef.current.find((item) => item.status === "queued");
        if (!next) break;
        try {
          await runPack(next.id);
        } catch (caught) {
          updatePack(next.id, (item) => ({
            ...item,
            status: "failed",
            error: friendlyUploadError(caught),
          }));
        }
        // 防御：任务没有推进状态时不要原地死循环
        if (getPack(next.id)?.status === "queued") {
          updatePack(next.id, (item) => ({
            ...item,
            status: "failed",
            error: "队列任务异常结束，请点「重试」继续。",
          }));
        }
      }
    } finally {
      pumpRef.current = false;
    }
  };

  const finishPaused = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow) return;
    const tasks = packNow.tasks.map((task) =>
      task.status === "uploading" ? { ...task, status: "pending" as const, progress: 0 } : task,
    );
    updatePack(packId, (item) => ({
      ...item,
      tasks,
      status: "paused",
      message: "已暂停。已上传成功的文件会保留，点「继续」从剩余文件接着传。",
    }));
  };

  const finishCancelled = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow) return;
    const tasks = packNow.tasks.map((task) =>
      task.status === "uploading" ? { ...task, status: "pending" as const, progress: 0 } : task,
    );
    const success = tasks.filter((task) => task.status === "success");
    const registeredNow = success.filter(
      (task) => task.kind === "audio" && task.fileID && packNow.registeredIds.includes(task.id),
    ).length;
    const cloudPending = success.filter(
      (task) => task.kind === "audio" && task.fileID && !packNow.registeredIds.includes(task.id),
    ).length;
    const imported = success.filter((task) => !task.fileID && task.kind === "audio").length;
    const detail =
      success.length === 0
        ? "还没有文件上传成功。"
        : `已成功 ${success.length} 个文件：${
            registeredNow > 0 ? `${registeredNow} 个已登记并保留在采样库；` : ""
          }${
            cloudPending > 0
              ? `${cloudPending} 个已直传到云存储但未登记，不会出现在采样库（文件仍保留在云存储，可在控制台清理）；`
              : ""
          }${
            imported > 0 ? `${imported} 个逐文件模式的文件已即时入库，取消不会删除；` : ""
          }剩余文件已停止。`;
    updatePack(packId, (item) => ({ ...item, tasks, status: "cancelled", message: `已取消。${detail}` }));
  };

  const uploadToCloud = async (
    task: Task,
    slug: string,
    used: Set<string>,
    onProgress: (percent: number) => void,
  ): Promise<{ fileID: string; cloudPath: string }> => {
    const app = getCloudbaseApp();
    const cloudName = task.cloudPath ? task.cloudPath.split("/").pop() ?? "" : safeCloudName(task.entry.name, used);
    const folder =
      task.kind === "cover" ? "covers" : task.kind === "preview" ? "previews" : task.kind === "midi" ? "midi" : "audio";
    const cloudPath = task.cloudPath ?? `samples/${folder}/${slug}/${cloudName}`;
    const result = await app.uploadFile({
      cloudPath,
      filePath: task.entry.file,
      headers: { "Content-Type": contentTypeOf(task.entry) },
      onUploadProgress: (event: unknown) => {
        const detail = event as { loaded?: number; total?: number; progress?: number };
        let percent = 0;
        if (typeof detail.progress === "number") percent = detail.progress <= 1 ? detail.progress * 100 : detail.progress;
        else if (detail.total) percent = ((detail.loaded ?? 0) / detail.total) * 100;
        onProgress(Math.max(1, Math.min(99, Math.round(percent))));
      },
    });
    return { fileID: result.fileID, cloudPath };
  };

  /** 单批登记：超过 REGISTER_TIMEOUT_MS 未返回就中止，避免浏览器一直挂着 */
  const requestRegistration = async (
    files: RegisterFile[],
    fields: UploadFields,
    cover?: RegisterFile,
    preview?: RegisterFile,
    midi?: RegisterFile,
  ): Promise<RegisterResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REGISTER_TIMEOUT_MS);
    try {
      const response = await fetch("/api/admin/import-cloud", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pack: fields.pack,
          slug: fields.slug,
          genre: fields.genre,
          bpm: fields.bpm,
          free: fields.free === "1",
          packDescription: fields.packDescription,
          files,
          cover,
          preview,
          midi,
        }),
        signal: controller.signal,
      });
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        throw new Error(`服务器返回异常（HTTP ${response.status}），请稍后重试。`);
      }
      const payload = (await response.json()) as RegisterResult;
      if (!response.ok || !payload.ok) throw new Error(payload.error || "登记失败");
      return payload;
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") {
        throw new Error(
          `单批登记超过 ${REGISTER_TIMEOUT_MS / 1000} 秒未返回，已中止；会自动拆成更小的批次重试，已完成条目不会重复写入。`,
        );
      }
      throw caught;
    } finally {
      clearTimeout(timer);
    }
  };

  /** 单个文件导致的登记错误：隔离后只标记该文件，不拖垮整包 */
  const isFileLevelRegistrationError = (message: string): boolean => {
    if (/网络|超时|timeout|gateway|JSON|网关|未就绪|权限|管理员/i.test(message)) return false;
    return /波形|文件|云端对象|路径|格式|大小|类型|封面|不支持|规范|无法访问/.test(message);
  };

  /** 云存储成功后登记：按耗时预算自适应切批，批与批串行，单批失败只重试该批 */
  const registerCloudForPack = async (
    packId: string,
    audioTasks: Task[],
    cover: Task | null,
    preview: Task | null,
    midi: Task | null,
    fields: UploadFields,
    control: PackControl,
  ): Promise<boolean> => {
    const batches = planRegisterBatches(audioTasks);
    let imported = 0;
    let skipped = 0;
    let lengthFailureCount = 0;
    let committedBatches = 0;
    // 封面 / 预览 / MIDI 是整包共用的，登记失败时先摘掉它们继续音频，避免拖垮所有文件
    let skipCover = false;
    let skipPreview = false;
    let skipMidi = false;
    updatePack(packId, (item) => ({
      ...item,
      status: "registering",
      message:
        batches.length > 1
          ? `正在登记采样元数据（计划 ${batches.length} 批，每批按耗时自动控制）…`
          : "正在登记采样元数据…",
    }));

    /** 提交一批并写回清单；失败时抛出，由外层决定是否拆批重试 */
    const commitBatch = async (batch: Task[], label: string) => {
      // 封面 / 预览 / MIDI 每一批都带上：服务端会写回该包所有记录，避免分批后部分记录用回退封面
      const useCover = Boolean(cover && !skipCover);
      const usePreview = Boolean(preview && !skipPreview);
      const useMidi = Boolean(midi && !skipMidi);
      updatePack(packId, (item) => ({ ...item, message: label }));
      const payload = await requestRegistration(
        batch.map((task) => ({
          fileID: task.fileID as string,
          name: task.entry.name,
          size: task.entry.file.size,
          waveform: task.waveform,
          length: task.length,
        })),
        fields,
        useCover && cover
          ? { fileID: cover.fileID as string, name: cover.entry.name, size: cover.entry.file.size }
          : undefined,
        usePreview && preview
          ? { fileID: preview.fileID as string, name: preview.entry.name, size: preview.entry.file.size }
          : undefined,
        useMidi && midi
          ? { fileID: midi.fileID as string, name: midi.entry.name, size: midi.entry.file.size }
          : undefined,
      );

      if (payload.manifestWritten) {
        // 服务端已直接把清单写回云存储，不再把整份清单（数 MB）传回浏览器重复上传
      } else {
        const manifest = Array.isArray(payload.manifest) ? payload.manifest : [];
        if (manifest.length === 0) throw new Error("登记返回的采样清单为空，已中止写入。");
        // 旧版接口兜底：每批都写回清单，中途失败时已完成的批次不会丢
        await writeManifest(manifest);
      }

      imported += payload.imported ?? 0;
      skipped += payload.skipped ?? 0;
      committedBatches += 1;
      if (Array.isArray(payload.lengthFailures) && payload.lengthFailures.length > 0) {
        lengthFailureCount += payload.lengthFailures.length;
        console.warn("[采样登记] 以下采样未能写入时长", payload.lengthFailures);
      }
      const batchIds = Array.isArray(payload.ids) ? (payload.ids as string[]) : [];
      const batchFileIDs = batch.map((task) => task.fileID as string);
      if (useCover && cover) batchFileIDs.push(cover.fileID as string);

      updatePack(packId, (item) => ({
        ...item,
        registeredIds: [...item.registeredIds, ...batch.map((task) => task.id)],
        coverRegistered: item.coverRegistered || useCover,
        previewRegistered: item.previewRegistered || usePreview,
        midiRegistered: item.midiRegistered || useMidi,
        justRegistered: {
          ids: [...(item.justRegistered?.ids ?? []), ...batchIds],
          fileIDs: [...(item.justRegistered?.fileIDs ?? []), ...batchFileIDs],
        },
      }));
    };

    /** 批次失败后的恢复：超时/网关错误拆成两半继续；单文件业务错误只标记该文件 */
    const recoverBatch = async (batch: Task[], reason: string, label: string): Promise<void> => {
      if (batch.length > 1) {
        const timedOut = /超时|timeout|504|网关/.test(reason);
        updatePack(packId, (item) => ({
          ...item,
          message: `登记批次未完成（${batch.length} 个文件），正在拆成两批继续…`,
        }));
        // 网关 504 时服务端可能还在收尾，稍等再发，避免叠加压力
        if (timedOut) await new Promise((resolve) => setTimeout(resolve, 1200));
        const mid = Math.ceil(batch.length / 2);
        for (const half of [batch.slice(0, mid), batch.slice(mid)]) {
          if (control.cancelled) return;
          try {
            await commitBatch(half, label);
          } catch (caught) {
            await recoverBatch(half, friendlyUploadError(caught), label);
          }
        }
        return;
      }
      if (isFileLevelRegistrationError(reason)) {
        updateTask(packId, batch[0].id, { status: "error", progress: 0, error: reason });
        return;
      }
      // 单条也超时时不把该文件标成失败：保持“已上传未登记”，点继续登记还能再试
      throw new Error(reason);
    };

    try {
      if (audioTasks.length === 0) {
        // 只补包级附件（音频之前已经登记过）
        await commitBatch([], "正在登记包级附件…");
      }
      let processed = 0;
      for (const batch of batches) {
        if (control.cancelled) return false;
        const start = processed + 1;
        processed += batch.length;
        const batchLabel =
          batches.length > 1
            ? `正在登记采样元数据 ${start}-${processed}/${audioTasks.length}…`
            : "正在登记采样元数据…";
        try {
          await commitBatch(batch, batchLabel);
        } catch (caught) {
          let reason = friendlyUploadError(caught);
          if (cover && !skipCover && /封面/.test(reason)) {
            // 封面问题会让整批 400：把封面标记为失败，摘掉封面后重试这一批音频
            skipCover = true;
            updateTask(packId, cover.id, { status: "error", progress: 0, error: reason });
            updatePack(packId, (item) => ({
              ...item,
              message: "封面登记失败，已跳过封面继续登记音频…",
            }));
            try {
              await commitBatch(batch, batchLabel);
              continue;
            } catch (retryCaught) {
              reason = friendlyUploadError(retryCaught);
            }
          }
          if (preview && !skipPreview && /预览/.test(reason)) {
            // 预览音频问题同样会让整批 400：标记预览失败，摘掉后重试音频
            skipPreview = true;
            updateTask(packId, preview.id, { status: "error", progress: 0, error: reason });
            updatePack(packId, (item) => ({
              ...item,
              message: "包预览音频登记失败，已跳过预览继续登记采样…",
            }));
            try {
              await commitBatch(batch, batchLabel);
              continue;
            } catch (retryCaught) {
              reason = friendlyUploadError(retryCaught);
            }
          }
          if (midi && !skipMidi && /MIDI/i.test(reason)) {
            // MIDI 包问题会让整批 400：标记 MIDI 失败，摘掉后重试音频
            skipMidi = true;
            updateTask(packId, midi.id, { status: "error", progress: 0, error: reason });
            updatePack(packId, (item) => ({
              ...item,
              message: "MIDI 包登记失败，已跳过 MIDI 继续登记采样…",
            }));
            try {
              await commitBatch(batch, batchLabel);
              continue;
            } catch (retryCaught) {
              reason = friendlyUploadError(retryCaught);
            }
          }
          await recoverBatch(batch, reason, batchLabel);
        }
      }

      updatePack(packId, (item) => ({
        ...item,
        registered: true,
        error: "",
        message:
          audioTasks.length === 0
            ? "已登记包级附件。刷新采样库即可看到。"
            : `已登记 ${imported} 段采样${skipped ? `，跳过 ${skipped} 个重复文件` : ""}${
                committedBatches > 1 ? `（分 ${committedBatches} 批提交）` : ""
              }${lengthFailureCount ? `；${lengthFailureCount} 条未能读取时长，已标记为 —（详见控制台）` : ""}。刷新采样库即可看到。`,
      }));
      return true;
    } catch (caught) {
      const packNow = getPack(packId);
      const stats = packNow ? packStats(packNow) : null;
      const remaining = stats?.unregistered.length ?? audioTasks.length;
      const completed = Math.max(0, audioTasks.length - remaining);
      const nextName = stats?.unregistered[0]?.entry.name;
      updatePack(packId, (item) => ({
        ...item,
        error:
          remaining > 0
            ? `登记中断：已完成 ${completed}/${audioTasks.length} 条，剩余 ${remaining} 条未登记${
                nextName ? `，卡在「${nextName}」附近` : ""
              }。${friendlyUploadError(caught)} 点下方「重新提交登记（${remaining} 段）」会从第 ${
                completed + 1
              } 条继续，已完成的不会重复写入。`
            : `登记失败：${friendlyUploadError(caught)} 请稍后点「重新提交登记」重试。`,
      }));
      return false;
    }
  };

  /** 逐文件上传完成后，用最终元数据统一收口 */
  const finalizeForPack = async (packId: string, fields: UploadFields) => {
    updatePack(packId, (item) => ({ ...item, message: "正在收口包信息…" }));
    const previewTask = getPack(packId)?.tasks.find(
      (task) => task.id === getPack(packId)?.previewTaskId && task.status === "success",
    );
    const midiTask = getPack(packId)?.tasks.find((task) => task.kind === "midi" && task.status === "success");
    const response = await fetch("/api/admin/import-finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pack: fields.pack,
        slug: fields.slug,
        genre: fields.genre,
        bpm: fields.bpm,
        free: fields.free === "1",
        packDescription: fields.packDescription,
        previewUrl: previewTask?.previewUrl,
        previewName: previewTask?.entry.name,
        midiUrl: midiTask?.midiUrl,
        midiName: midiTask?.entry.name,
        midiSize: midiTask?.midiSize ?? midiTask?.entry.file.size,
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; updated?: number; error?: string };
    if (!response.ok || !payload.ok) throw new Error(payload.error || "收口失败");
    updatePack(packId, (item) => ({
      ...item,
      registered: true,
      message: `已导入并收口 ${payload.updated ?? 0} 段采样。刷新采样库即可看到。`,
    }));
  };

  /** 主流程：一个包从上传到登记，全程可被暂停 / 取消打断 */
  const runPack = async (packId: string) => {
    const initial = getPack(packId);
    if (!initial) return;
    if (SETTLED_STATUSES.includes(initial.status)) return;

    const control: PackControl = { paused: false, cancelled: false };
    controlsRef.current.set(packId, control);
    setExpandedId(packId);

    const fields = initial.fields;
    if (!fields.pack.trim() || !fields.slug) {
      updatePack(packId, (item) => ({
        ...item,
        status: "failed",
        error: "包名或上传目录为空，请点「详情」把包名改好后再重试。",
      }));
      return;
    }
    const sameSlug = packsRef.current.find(
      (item) => item.id !== packId && item.fields.slug === fields.slug && !SETTLED_STATUSES.includes(item.status),
    );
    if (sameSlug) {
      updatePack(packId, (item) => ({
        ...item,
        status: "failed",
        error: `队列里已有同目录（${fields.slug}）的包「${sameSlug.fields.pack}」，请改名后再重试。`,
      }));
      return;
    }
    const registrationOnly = Boolean(initial.registrationOnly);
    const retryTaskId = initial.retryTaskId;
    const strategy: Strategy = detectStrategy(storeUser);

    updatePack(packId, (item) => ({
      ...item,
      status: registrationOnly ? "registering" : "uploading",
      strategy,
      error: "",
      message: registrationOnly ? "正在重新提交登记…" : "",
      notice:
        !registrationOnly && strategy === "file"
          ? "未检测到可用的云存储登录，已自动使用逐文件上传（单文件上限 9.5MB）；配置好直传后会自动优先直传。"
          : "",
      justRegistered: registrationOnly ? item.justRegistered : null,
      registrationOnly: false,
      retryTaskId: undefined,
      tasks: item.tasks.map((task) => {
        if (task.kind === "preview" && task.id !== item.previewTaskId && task.status !== "success") {
          return {
            ...task,
            status: "skipped" as const,
            progress: 0,
            skipReason: UNSELECTED_PREVIEW_REASON,
          };
        }
        return task.status === "uploading" ? { ...task, status: "pending" as const, progress: 0 } : task;
      }),
    }));

    if (!registrationOnly) {
      // 解码可能还没做完，上传前补齐缺失的峰值
      const missing = getPack(packId)?.tasks.filter((task) => task.kind === "audio" && !task.waveform) ?? [];
      if (missing.length > 0) {
        let done = 0;
        updatePack(packId, (item) => ({ ...item, message: `正在解码波形 0/${missing.length}…` }));
        await mapWithLimit(missing, WAVEFORM_CONCURRENCY, async (task) => {
          if (control.cancelled || control.paused) return;
          const waveform = await computeWaveformFromFile(task.entry.file);
          if (waveform) updateTask(packId, task.id, { waveform });
          done += 1;
          updatePack(packId, (item) => ({ ...item, message: `正在解码波形 ${done}/${missing.length}…` }));
        });
      }
      if (control.cancelled) {
        finishCancelled(packId);
        return;
      }
      if (control.paused) {
        finishPaused(packId);
        return;
      }

      const total = getPack(packId)?.tasks.length ?? 0;
      const order = retryTaskId ? [retryTaskId] : (getPack(packId)?.tasks.map((task) => task.id) ?? []);
      const used = new Set<string>();
      for (const task of getPack(packId)?.tasks ?? []) {
        const name = task.cloudPath?.split("/").pop();
        if (name) used.add(name.toLowerCase());
      }

      let activeStrategy: Strategy = getPack(packId)?.strategy || strategy;

      for (const taskId of order) {
        if (control.cancelled) {
          finishCancelled(packId);
          return;
        }
        if (control.paused) {
          finishPaused(packId);
          return;
        }
        const packNow = getPack(packId);
        const task = packNow?.tasks.find((item) => item.id === taskId);
        if (!packNow || !task || task.status === "success" || task.status === "skipped") continue;

        const ordinal = order.indexOf(taskId) + 1;
        updatePack(packId, (item) => ({
          ...item,
          message: `正在上传第 ${ordinal}/${total} 个文件：${task.entry.name}`,
        }));
        updateTask(packId, taskId, { status: "uploading", progress: 0, error: undefined, blocked: false });

        if (activeStrategy === "cloud") {
          try {
            const result = await uploadToCloud(task, fields.slug, used, (percent) =>
              updateTask(packId, taskId, { progress: percent }),
            );
            updateTask(packId, taskId, {
              status: "success",
              progress: 100,
              fileID: result.fileID,
              cloudPath: result.cloudPath,
            });
          } catch (caught) {
            if (control.cancelled) {
              updateTask(packId, taskId, { status: "pending", progress: 0 });
              finishCancelled(packId);
              return;
            }
            if (canFallback(caught)) {
              activeStrategy = "file";
              updatePack(packId, (item) => ({
                ...item,
                strategy: "file",
                notice: "云存储直传不可用，已自动切换到逐文件上传继续，不需要手动操作。",
              }));
              if (task.entry.file.size > MAX_SINGLE_BYTES) {
                updateTask(packId, taskId, {
                  status: "error",
                  progress: 0,
                  blocked: true,
                  error: `文件有 ${formatSize(task.entry.file.size)}，超过逐文件上传的 9.5MB 上限，且云存储直传当前不可用；请压缩或拆分后再传。`,
                });
              } else {
                const result = await postFile(
                  task,
                  fields,
                  (percent) => updateTask(packId, taskId, { progress: percent }),
                  (abort) => {
                    control.abort = abort ?? undefined;
                  },
                );
                if (result.aborted) {
                  updateTask(packId, taskId, { status: "pending", progress: 0 });
                  if (control.cancelled) finishCancelled(packId);
                  else finishPaused(packId);
                  return;
                }
                updateTask(
                  packId,
                  taskId,
                  result.ok
                    ? { status: "success", progress: 100, previewUrl: result.previewUrl, midiUrl: result.midiUrl, midiSize: result.midiSize }
                    : { status: "error", progress: 0, error: result.error || "上传失败" },
                );
              }
            } else {
              updateTask(packId, taskId, {
                status: "error",
                progress: 0,
                error: friendlyUploadError(caught),
              });
            }
          }
        } else if (task.entry.file.size > MAX_SINGLE_BYTES) {
          updateTask(packId, taskId, {
            status: "error",
            progress: 0,
            blocked: true,
            error: `文件有 ${formatSize(task.entry.file.size)}，超过逐文件上传的 9.5MB 上限；配置好云存储直传后可以上传更大的文件。`,
          });
        } else {
          const result = await postFile(
            task,
            fields,
            (percent) => updateTask(packId, taskId, { progress: percent }),
            (abort) => {
              control.abort = abort ?? undefined;
            },
          );
          if (result.aborted) {
            updateTask(packId, taskId, { status: "pending", progress: 0 });
            if (control.cancelled) finishCancelled(packId);
            else finishPaused(packId);
            return;
          }
          updateTask(
            packId,
            taskId,
            result.ok
              ? { status: "success", progress: 100, previewUrl: result.previewUrl, midiUrl: result.midiUrl, midiSize: result.midiSize }
              : { status: "error", progress: 0, error: result.error || "上传失败" },
          );
        }
        control.abort = undefined;
      }

      if (control.cancelled) {
        finishCancelled(packId);
        return;
      }
      if (control.paused) {
        finishPaused(packId);
        return;
      }
    }

    // 登记：云存储成功的按批登记，逐文件成功的统一收口
    const afterUpload = getPack(packId);
    if (!afterUpload) return;
    const cover = afterUpload.tasks.find(
      (task) => task.kind === "cover" && task.status === "success" && task.fileID,
    ) ?? null;
    const preview = afterUpload.tasks.find(
      (task) =>
        task.id === afterUpload.previewTaskId &&
        task.kind === "preview" &&
        task.status === "success" &&
        Boolean(task.fileID || task.previewUrl),
    ) ?? null;
    const cloudAudio = afterUpload.tasks.filter(
      (task) =>
        task.kind === "audio" &&
        task.status === "success" &&
        task.fileID &&
        !afterUpload.registeredIds.includes(task.id),
    );
    const midi = afterUpload.tasks.find(
      (task) => task.kind === "midi" && task.status === "success" && Boolean(task.fileID),
    ) ?? null;

    let registrationOk = true;
    const previewNeedsRegister = Boolean(preview?.fileID && !afterUpload.previewRegistered);
    const midiNeedsRegister = Boolean(midi?.fileID && !afterUpload.midiRegistered);
    if (cloudAudio.length > 0 || previewNeedsRegister || midiNeedsRegister) {
      registrationOk = await registerCloudForPack(packId, cloudAudio, cover, preview, midi, fields, control);
    } else if (cover && !afterUpload.coverRegistered) {
      updatePack(packId, (item) => ({
        ...item,
        message: "封面已上传到云存储；没有新的音频需要登记。已入库的采样包不会自动换封面。",
      }));
    }

    if (control.cancelled) {
      finishCancelled(packId);
      return;
    }

    const beforeFinalize = getPack(packId);
    const needFinalize = beforeFinalize
      ? beforeFinalize.tasks.some((task) => task.status === "success" && !task.fileID)
      : false;
    if (needFinalize && registrationOk) {
      try {
        await finalizeForPack(packId, fields);
      } catch (caught) {
        registrationOk = false;
        updatePack(packId, (item) => ({ ...item, error: friendlyUploadError(caught) }));
      }
    }

    const final = getPack(packId);
    if (!final) return;
    const stats = packStats(final);
    const unfinished = stats.pending + stats.uploading;
    if (stats.failed > 0) {
      updatePack(packId, (item) => ({
        ...item,
        status: "failed",
        error:
          item.error ||
          `有 ${stats.failed} 个文件失败，可在详情里单条重试或跳过；点「重试」会继续整个包。`,
      }));
    } else if (!registrationOk) {
      updatePack(packId, (item) => ({ ...item, status: "failed" }));
    } else if (unfinished > 0) {
      updatePack(packId, (item) => ({
        ...item,
        status: "failed",
        error: `还有 ${unfinished} 个文件未上传，点「重试」继续。`,
      }));
    } else if (stats.success === 0) {
      if (stats.skipped > 0) {
        updatePack(packId, (item) => ({
          ...item,
          status: "completed",
          error: "",
          message: `完成：没有可入库的音频，${stats.skipped} 个文件已跳过。`,
        }));
      } else {
        updatePack(packId, (item) => ({
          ...item,
          status: "failed",
          error: "没有文件上传成功，请检查后重试。",
        }));
      }
    } else {
      const hasPreview = final.tasks.some(
        (task) => task.id === final.previewTaskId && task.kind === "preview" && task.status === "success",
      );
      const hasMidi = final.tasks.some((task) => task.kind === "midi" && task.status === "success");
      updatePack(packId, (item) => ({
        ...item,
        status: "completed",
        message: `完成：共 ${stats.audioSuccess} 条音频${hasPreview ? " + 1 个包预览" : ""}${hasMidi ? " + 1 个 MIDI 包" : ""}${cover ? " + 1 张封面" : ""}${
          stats.skipped > 0 ? `，跳过 ${stats.skipped} 个文件` : ""
        }。`,
      }));
    }
  };

  // ---------- 队列操作 ----------

  const enqueueDraft = async () => {
    if (draftDecoding) return;
    if (!draftTasks.some((task) => task.kind === "audio")) {
      setDraftError("请先选择包含音频的文件、文件夹或 ZIP（支持 wav / mp3 / ogg / flac）。");
      return;
    }
    const packName = pack.trim();
    if (!packName) {
      setDraftError("请先填写包名。");
      return;
    }
    if (!resolvedSlug) {
      setDraftError("包名无法生成上传目录，请换一个包含字母或数字的包名。");
      return;
    }
    const duplicate = packsRef.current.find(
      (item) => item.fields.slug === resolvedSlug && !SETTLED_STATUSES.includes(item.status),
    );
    if (duplicate) {
      setDraftError(
        `队列里已有同目录（${resolvedSlug}）的包「${duplicate.fields.pack}」，请改名或等它完成后再加入。`,
      );
      return;
    }

    let midiTask: Task | null = null;
    if (draftUseMidi && draftMidi.length > 0) {
      try {
        const zipFile = await buildMidiZip(draftMidi, packName);
        midiTask = {
          id: `midi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          entry: { file: zipFile, name: zipFile.name },
          kind: "midi",
          status: "pending",
          progress: 0,
        };
      } catch (caught) {
        setDraftError(`MIDI 打包失败：${friendlyUploadError(caught)}`);
        return;
      }
    }

    const job: PackJob = {
      id: `pack-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fields: {
        pack: packName,
        slug: resolvedSlug,
        genre: genre.trim(),
        bpm: bpm.trim(),
        free: free ? "1" : "0",
        packDescription: packDescription.trim(),
      },
      tasks: [...draftTasks.map((task) => ({ ...task })), ...(midiTask ? [midiTask] : [])],
      status: "queued",
      registered: false,
      previewTaskId: draftPreviewId || undefined,
      previewRegistered: false,
      midiRegistered: false,
      registeredIds: [],
      coverRegistered: false,
      strategy: "",
      message: "排队中，等待前面的包完成。",
      error: "",
      notice: "",
      justRegistered: null,
    };

    applyPacks([...packsRef.current, job]);
    setExpandedId(job.id);
    resetDraft();
    setDraftMessage(`已将「${packName}」加入队列，可以继续选择下一个包。`);
    void pumpQueue();
  };

  const editQueuedFields = (packId: string, patch: Partial<UploadFields>) => {
    updatePack(packId, (item) => {
      if (item.status !== "queued") return item;
      const fields = { ...item.fields, ...patch };
      if (patch.pack !== undefined) fields.slug = slugFromName(patch.pack);
      return { ...item, fields };
    });
  };

  const setPackPreview = (packId: string, taskId: string) => {
    updatePack(packId, (item) => {
      if (item.status !== "queued") return item;
      return { ...item, previewTaskId: taskId || undefined };
    });
  };

  const pausePack = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow || packNow.status !== "uploading") return;
    const control = controlsRef.current.get(packId);
    if (!control) return;
    control.paused = true;
    if (control.abort) {
      // 逐文件上传能立即中止当前请求；直传没有中止接口，会在当前文件结束后暂停
      control.abort();
      updatePack(packId, (item) => ({ ...item, message: "正在暂停…" }));
    } else {
      updatePack(packId, (item) => ({ ...item, message: "当前文件上传完成后暂停…" }));
    }
  };

  const cancelPack = (packId: string) => {
    setPendingCancelId("");
    const packNow = getPack(packId);
    if (!packNow) return;
    if (!["queued", "uploading", "registering", "paused"].includes(packNow.status)) return;
    if (packNow.status === "queued") {
      updatePack(packId, (item) => ({ ...item, status: "cancelled", message: "已取消排队，尚未上传任何文件。" }));
      return;
    }
    const control = controlsRef.current.get(packId);
    if (!control) {
      updatePack(packId, (item) => ({ ...item, status: "cancelled", message: "已取消。" }));
      return;
    }
    control.cancelled = true;
    control.paused = false;
    control.abort?.();
    if (packNow.status === "paused") {
      finishCancelled(packId);
      return;
    }
    updatePack(packId, (item) => ({
      ...item,
      message: "正在取消，当前正在传输的文件会先结束…",
    }));
  };

  const resumePack = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow || packNow.status !== "paused") return;
    updatePack(packId, (item) => ({ ...item, status: "queued", message: "等待继续…" }));
    void pumpQueue();
  };

  const skipPack = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow || !["queued", "failed", "cancelled"].includes(packNow.status)) return;
    updatePack(packId, (item) => ({ ...item, status: "skipped", message: "已跳过，不再自动上传。" }));
  };

  const retryPack = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow || ACTIVE_STATUSES.includes(packNow.status)) return;
    updatePack(packId, (item) => ({
      ...item,
      status: "queued",
      error: "",
      message: "等待重试…",
      retryTaskId: undefined,
      registrationOnly: false,
      tasks: item.tasks.map((task) =>
        task.status === "error" ? { ...task, status: "pending" as const, progress: 0, error: undefined, blocked: false } : task,
      ),
    }));
    void pumpQueue();
  };

  /** 单条重试：只重新上传这一条，成功后只登记未登记过的内容 */
  const retryTask = (packId: string, taskId: string) => {
    const packNow = getPack(packId);
    if (!packNow || ACTIVE_STATUSES.includes(packNow.status)) return;
    const task = packNow.tasks.find((item) => item.id === taskId);
    if (!task || task.status !== "error") return;
    updatePack(packId, (item) => ({
      ...item,
      status: "queued",
      error: "",
      message: "等待单条重试…",
      retryTaskId: taskId,
      registrationOnly: false,
      tasks: item.tasks.map((current) =>
        current.id === taskId
          ? { ...current, status: "pending" as const, progress: 0, error: undefined, blocked: false }
          : current,
      ),
    }));
    void pumpQueue();
  };

  /** 手动跳过一个失败文件：不再重试、不登记、不进入采样库；若包已停下则立即结算 */
  const skipTask = (packId: string, taskId: string) => {
    const packNow = getPack(packId);
    if (!packNow) return;
    const target = packNow.tasks.find((task) => task.id === taskId);
    if (!target || target.status !== "error") return;
    updatePack(packId, (item) => ({
      ...item,
      error: "",
      message: `已跳过「${target.entry.name}」，该文件不会重试，也不会进入采样库。`,
      tasks: item.tasks.map((task) =>
        task.id === taskId
          ? { ...task, status: "skipped" as const, progress: 0, skipReason: task.error || "已手动跳过" }
          : task,
      ),
    }));

    const after = getPack(packId);
    if (!after || ACTIVE_STATUSES.includes(after.status) || after.status === "queued") return;
    const stats = packStats(after);
    if (stats.failed > 0 || stats.pending > 0 || stats.uploading > 0) return;
    if (stats.unregistered.length > 0) {
      // 失败项清空后还有未登记的云文件，自动补登记，让队列继续
      updatePack(packId, (item) => ({
        ...item,
        status: "queued",
        message: "失败文件已跳过，正在补登记剩余文件…",
        registrationOnly: true,
      }));
      void pumpQueue();
      return;
    }
    updatePack(packId, (item) => ({
      ...item,
      status: "completed",
      error: "",
      message: `完成：共 ${stats.audioSuccess} 条音频${stats.skipped > 0 ? `，跳过 ${stats.skipped} 个文件` : ""}。`,
    }));
  };

  const resubmitRegistration = (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow || ACTIVE_STATUSES.includes(packNow.status) || packNow.status === "queued") return;
    if (packStats(packNow).unregistered.length === 0) return;
    updatePack(packId, (item) => ({
      ...item,
      status: "queued",
      error: "",
      message: "等待重新提交登记…",
      registrationOnly: true,
      retryTaskId: undefined,
    }));
    void pumpQueue();
  };

  /** 撤销某个包本次登记：先改清单，再删云端文件，避免列表指向已删除对象 */
  const undoRegistration = async (packId: string) => {
    const packNow = getPack(packId);
    if (!packNow?.justRegistered) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/import-cloud", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: packNow.justRegistered.ids }),
      });
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        throw new Error(`服务器返回异常（HTTP ${response.status}），请稍后重试。`);
      }
      const payload = (await response.json()) as { ok?: boolean; removed?: number; error?: string; manifest?: unknown };
      if (!response.ok || !payload.ok) throw new Error(payload.error || "撤销失败");

      const manifest = Array.isArray(payload.manifest) ? payload.manifest : [];
      await writeManifest(manifest);

      if (packNow.justRegistered.fileIDs.length > 0) {
        try {
          await (getCloudbaseApp() as unknown as { deleteFile: (args: { fileList: string[] }) => Promise<unknown> }).deleteFile({
            fileList: packNow.justRegistered.fileIDs,
          });
        } catch (caught) {
          throw new Error(`记录已撤销，但云端文件删除失败：${friendlyUploadError(caught)}`);
        }
      }

      updatePack(packId, (item) => ({
        ...item,
        justRegistered: null,
        registered: false,
        registeredIds: [],
        coverRegistered: false,
        status: "cancelled",
        error: "",
        message: `已撤销 ${payload.removed ?? 0} 条登记，并删除 ${packNow.justRegistered?.fileIDs.length ?? 0} 个云端文件。`,
      }));
    } catch (caught) {
      setError(friendlyUploadError(caught));
    } finally {
      setBusy(false);
    }
  };

  /** 给历史直传的采样补齐真实波形：服务端解析，浏览器写回清单 */
  const backfillWaveforms = async () => {
    setBusy(true);
    setError("");
    setMessage("正在检查缺失波形…");
    try {
      const responseSamples = await fetch("/api/samples", { cache: "no-store" });
      const payloadSamples = (await responseSamples.json()) as { samples?: Array<Record<string, unknown>> };
      const current = Array.isArray(payloadSamples.samples) ? payloadSamples.samples : [];
      const pending = current.filter((item) => !isValidWaveform(item.waveform)).map((item) => String(item.id ?? ""));
      if (pending.length === 0) {
        setMessage("所有采样都已有真实波形，无需补齐。");
        return;
      }

      const byId = new Map(current.map((item) => [String(item.id ?? ""), item]));
      let updated = 0;
      const failures: string[] = [];

      for (let index = 0; index < pending.length; index += 3) {
        const batch = pending.slice(index, index + 3);
        setMessage(`正在补齐波形 ${Math.min(index + batch.length, pending.length)}/${pending.length}…`);
        const response = await fetch("/api/admin/backfill-waveforms", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: batch }),
        });
        const payload = (await response.json()) as {
          ok?: boolean;
          error?: string;
          entries?: Array<{ id: string; waveform: number[] }>;
          failed?: Array<{ id: string; title?: string; reason: string }>;
        };
        if (!response.ok || !payload.ok) throw new Error(payload.error || "补齐波形失败");
        for (const entry of payload.entries ?? []) {
          const existing = byId.get(entry.id);
          if (existing && isValidWaveform(entry.waveform)) {
            byId.set(entry.id, { ...existing, waveform: entry.waveform });
            updated += 1;
          }
        }
        for (const item of payload.failed ?? []) failures.push(`${item.title || item.id}：${item.reason}`);
      }

      await writeManifest(current.map((item) => byId.get(String(item.id ?? "")) ?? item));
      setMessage(
        `已补齐 ${updated} 条波形${failures.length > 0 ? `；${failures.length} 条未能解析：${failures.slice(0, 3).join("；")}` : ""}。`,
      );
    } catch (caught) {
      setMessage("");
      setError(friendlyUploadError(caught));
    } finally {
      setBusy(false);
    }
  };

  /**
   * 清理历史记录里被整包套上的假调性：
   * 服务端逐条按文件名重新推断，有真实依据的保留/修正，没有依据的清空；浏览器写回清单。
   */
  const normalizeKeys = async () => {
    setBusy(true);
    setError("");
    setMessage("正在检查调性…");
    try {
      const response = await fetch("/api/admin/normalize-keys", { method: "POST" });
      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        manifest?: unknown;
        cleared?: number;
        corrected?: number;
        kept?: number;
      };
      if (!response.ok || !payload.ok) throw new Error(payload.error || "清理调性失败");
      if (!Array.isArray(payload.manifest)) throw new Error("清理接口没有返回采样清单，已中止写入。");
      await writeManifest(payload.manifest);
      setMessage(
        `调性清理完成：清空 ${payload.cleared ?? 0} 条，修正 ${payload.corrected ?? 0} 条，保留 ${payload.kept ?? 0} 条。`,
      );
    } catch (caught) {
      setMessage("");
      setError(friendlyUploadError(caught));
    } finally {
      setBusy(false);
    }
  };

  const draftSucceeded = draftTasks.filter((task) => task.status === "success").length;

  const stats = packs.map((item) => ({ pack: item, ...packStats(item) }));
  const activePack = packs.find((item) => ACTIVE_STATUSES.includes(item.status)) ?? null;
  const settled = packs.length > 0 && packs.every((item) => SETTLED_STATUSES.includes(item.status));
  const completedPacks = packs.filter((item) => item.status === "completed");
  const failedPacks = packs.filter((item) => item.status === "failed");
  const inactivePacks = packs.filter((item) => item.status === "cancelled" || item.status === "skipped");
  const totalSamples = completedPacks.reduce((sum, item) => sum + packStats(item).audioSuccess, 0);
  const skippedItems = packs.flatMap((item) =>
    item.tasks
      .filter((task) => task.status === "skipped" && task.skipReason !== UNSELECTED_PREVIEW_REASON)
      .map((task) => ({
        key: `${item.id}-${task.id}`,
        pack: item.fields.pack,
        name: task.entry.name,
        reason: task.skipReason || task.error || "已手动跳过",
      })),
  );
  const detailPack = packs.find((item) => item.id === expandedId) ?? activePack;

  const autoBadge = (
    <span className="ml-1 rounded-[3px] bg-success-soft px-1 py-0.5 text-[9px] font-normal text-success-ink">已自动识别</span>
  );

  return (
    <section className="mx-auto max-w-[1100px] px-4 pt-5 md:px-6">
      <div className="rounded-[12px] border border-success-line bg-success-soft p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] text-success-ink">
              上传 · 多包队列
              <AdminBadge className="ml-1" />
            </p>
            <h2 className="mt-1 text-[20px] font-bold tracking-[-0.03em]">选一组文件加入队列，再继续选下一个包</h2>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-soft">
              每次选好一个包（文件、文件夹或 ZIP）后点「加入队列」，可以继续挑选下一个包。队列同一时间只上传一个包，
              前一个完成或失败后自动开始下一个；每个包的字段在开始上传前都可以修改。
            </p>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-soft">
              上传时优先走云存储直传并分批登记；直传不可用或单个文件超出直传限制时，会自动改用逐文件上传，
              不需要你手动切换，也不会重复提交已成功的批次。
            </p>
            <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-faint">
              云存储直传需要先在云开发控制台设置「公开读、仅管理员 uid 可写」，不会配置就点
              <Link
                href="/upload/guide"
                title="仅管理员可用"
                className="ml-1 inline-flex items-center gap-1 font-semibold text-success-ink underline"
              >
                <AdminBadge />
                云存储配置说明
              </Link>。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={draftDecoding}
              className="flex h-9 items-center gap-1.5 rounded-[6px] border border-success-line bg-card px-3 text-[12px] font-semibold text-success-ink hover:border-success disabled:opacity-60"
            >
              <Files className="size-4" />
              选择文件
            </button>
            <button
              type="button"
              onClick={() => void chooseFolder()}
              disabled={draftDecoding}
              className="flex h-9 items-center gap-1.5 rounded-[6px] border border-success-line bg-card px-3 text-[12px] font-semibold text-success-ink hover:border-success disabled:opacity-60"
            >
              <FolderOpen className="size-4" />
              选择文件夹
            </button>
            <button
              type="button"
              onClick={() => zipRef.current?.click()}
              disabled={draftDecoding}
              className="flex h-9 items-center gap-1.5 rounded-[6px] border border-success-line bg-card px-3 text-[12px] font-semibold text-success-ink hover:border-success disabled:opacity-60"
            >
              {draftDecoding ? <Loader2 className="size-4 animate-spin" /> : <FileArchive className="size-4" />}
              选择 ZIP
            </button>
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".wav,.mp3,.ogg,.flac,.jpg,.jpeg,.png,.webp,audio/*,image/*"
          className="hidden"
          onChange={(event) => {
            const files = event.target.files;
            event.target.value = "";
            if (files && files.length > 0) void prepare(fromFileList(files));
          }}
        />
        <input
          ref={zipRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            event.target.value = "";
            if (file) void pickZip(file);
          }}
        />
        <input
          ref={folderRef}
          type="file"
          multiple
          className="hidden"
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={(event) => {
            const files = event.target.files;
            event.target.value = "";
            if (files && files.length > 0) void prepare(fromFileList(files));
          }}
        />

        <div
          className="mt-4 flex flex-col items-center justify-center rounded-[8px] border border-dashed border-success-line bg-card/70 px-4 py-4 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            if (file && file.name.toLowerCase().endsWith(".zip")) void pickZip(file);
            else if (event.dataTransfer.files?.length) void prepare(fromFileList(event.dataTransfer.files));
          }}
        >
          <UploadCloud className="size-5 text-success-ink" />
          <p className="mt-1 text-[11px] text-mid">也可以把 ZIP、文件夹或音频文件拖到这里</p>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <label className="text-[10px] font-semibold text-mid">
            包名
            {autoFlags.pack && autoBadge}
            <input
              value={pack}
              onChange={(event) => {
                markTouched("pack");
                setPack(event.target.value);
              }}
              placeholder="例如：街头鼓组"
              className="mt-1 h-8 w-full rounded-[5px] border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-success"
            />
          </label>
          <label className="text-[10px] font-semibold text-mid">
            风格
            {autoFlags.genre && autoBadge}
            <input
              value={genre}
              onChange={(event) => {
                markTouched("genre");
                setGenre(event.target.value);
              }}
              placeholder="例如 Drums / Ambient"
              className="mt-1 h-8 w-full rounded-[5px] border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-success"
            />
          </label>
          <label className="text-[10px] font-semibold text-mid">
            BPM
            {autoFlags.bpm && autoBadge}
            <input
              value={bpm}
              onChange={(event) => {
                markTouched("bpm");
                setBpm(event.target.value);
              }}
              placeholder="74"
              className="mt-1 h-8 w-full rounded-[5px] border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-success"
            />
          </label>
          <label className="flex items-end gap-1.5 pb-1 text-[10px] font-semibold text-mid">
            <input
              type="checkbox"
              checked={free}
              onChange={(event) => {
                markTouched("free");
                setFree(event.target.checked);
              }}
              className="size-3.5 accent-[var(--success)]"
            />
            免费下载
            {autoFlags.free && autoBadge}
          </label>
        </div>

        {Object.values(autoFlags).some(Boolean) && (
          <p className="mt-1 text-[10px] leading-relaxed text-success-ink">
            以上「已自动识别」的字段是根据文件夹 / ZIP 名和文件名推断的，可以直接修改；改过的字段不会再被覆盖。
          </p>
        )}
        {pack.trim() && (
          <p className="mt-1 text-[10px] leading-relaxed text-faint">
            上传目录：<code className="rounded bg-card/70 px-1 py-0.5">{resolvedSlug || "—"}</code>
            （根据包名自动生成，不需要手动填写）
          </p>
        )}

        <label className="mt-3 block text-[10px] font-semibold text-mid">
          包介绍（选填）
          <textarea
            value={packDescription}
            onChange={(event) => setPackDescription(event.target.value)}
            rows={3}
            placeholder="填写后会显示在采样包详情页；留空则使用默认介绍。"
            className="mt-1 w-full resize-y rounded-[5px] border border-line-strong bg-card px-2 py-1.5 text-[11px] font-normal leading-relaxed outline-none focus:border-success"
          />
        </label>

        {draftTasks.length > 0 && (
          <div className="mt-3 rounded-[8px] border border-success-line bg-card p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-soft">
                当前草稿：共 {draftTasks.length} 个文件
                <span className="ml-2 font-normal text-faint">
                  {draftTasks.filter((task) => task.kind === "audio").length} 条音频
                  {draftTasks.some((task) => task.kind === "preview")
                    ? ` + ${draftTasks.filter((task) => task.kind === "preview").length} 个包预览`
                    : ""}
                  {draftTasks.some((task) => task.kind === "cover") ? " + 1 张封面" : ""}
                  {draftMidi.length > 0 ? ` + ${draftMidi.length} 个 MIDI` : ""}
                  {draftSucceeded > 0 ? ` · 已成功 ${draftSucceeded}` : ""}
                </span>
              </p>
              <p className="text-[10px] text-faint">
                {draftTasks.some((task) => task.kind === "cover")
                  ? `包封面：${draftTasks.find((task) => task.kind === "cover")?.entry.name}（自动识别）`
                  : "未识别到封面图（cover / artwork / folder / front / 封面）"}
              </p>
            </div>
            {draftTasks.some((task) => task.kind === "preview") && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[6px] border border-accent-soft bg-accent-soft/40 px-2 py-1.5">
                <span className="text-[10px] font-semibold text-accent-ink">包预览音频：</span>
                <select
                  value={draftPreviewId}
                  onChange={(event) => setDraftPreviewId(event.target.value)}
                  className="h-7 min-w-0 flex-1 rounded-[5px] border border-line-strong bg-card px-2 text-[10px] outline-none focus:border-success"
                >
                  <option value="">不使用预览</option>
                  {draftTasks
                    .filter((task) => task.kind === "preview")
                    .map((task) => (
                      <option key={task.id} value={task.id}>
                        {task.entry.name}
                      </option>
                    ))}
                </select>
                <span className="text-[9px] text-faint">自动识别 demo / preview / 试听，以及根目录同名或时长明显偏长的音频</span>
              </div>
            )}
            {draftMidi.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[6px] border border-success-line bg-success-soft px-2 py-1.5">
                <label className="flex items-center gap-1.5 text-[10px] font-semibold text-success-ink">
                  <input
                    type="checkbox"
                    checked={draftUseMidi}
                    onChange={(event) => setDraftUseMidi(event.target.checked)}
                    className="size-3.5 accent-[var(--success)]"
                  />
                  使用 MIDI 包
                </label>
                <span className="text-[9px] leading-relaxed text-mid">
                  检测到 {draftMidi.length} 个 .mid / .midi 文件（
                  {formatShortSize(draftMidi.reduce((sum, entry) => sum + entry.file.size, 0))}），加入队列时自动打包成
                  zip，作为包级附件下载，不进入采样列表、不计采样条数
                </span>
              </div>
            )}
            <ul className="mt-2 max-h-[180px] space-y-1 overflow-y-auto">
              {draftTasks.map((task, index) => (
                <li key={task.id} className="flex items-center gap-2 rounded-[6px] border border-success-line bg-card px-2.5 py-1.5">
                  <span className="w-6 shrink-0 text-[10px] font-mono text-faint">{index + 1}.</span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-soft">
                    {task.entry.name}
                    <span className="ml-1 text-[10px] text-faint">{formatSize(task.entry.file.size)}</span>
                    {task.kind === "cover" && (
                      <span className="ml-1 rounded bg-success-soft px-1 text-[9px] text-success-ink">封面</span>
                    )}
                    {task.kind === "preview" && (
                      <span className="ml-1 rounded bg-accent-soft px-1 text-[9px] text-accent-ink">
                        包预览{task.id === draftPreviewId ? "（已选）" : ""}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-faint">待入队</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void enqueueDraft()}
            disabled={draftDecoding || draftTasks.length === 0}
            className="flex h-9 items-center gap-1.5 rounded-[6px] bg-success px-3 text-[12px] font-bold text-white hover:bg-success-hover disabled:opacity-60"
          >
            {draftDecoding ? <Loader2 className="size-4 animate-spin" /> : <ListChecks className="size-4" />}
            加入队列（{draftTasks.filter((task) => task.kind === "audio").length} 条）
          </button>
          {draftTasks.length > 0 && !draftDecoding && (
            <button
              type="button"
              onClick={() => {
                resetDraft();
                setDraftMessage("");
                setDraftError("");
              }}
              className="text-[11px] font-semibold text-faint underline"
            >
              清空当前选择
            </button>
          )}
          {draftMessage && <span className="text-[11px] font-semibold text-success-ink">{draftMessage}</span>}
          {draftError && <span className="text-[11px] font-semibold text-danger-strong">{draftError}</span>}
        </div>

        <div className="mt-4 rounded-[8px] border border-warn-line bg-warn-soft p-2.5">
          <p className="text-[11px] font-semibold text-warn">队列只保存在当前页面内存中</p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-mid">
            刷新或关闭页面会丢失未完成的队列（浏览器不保留文件引用），已经上传并登记完成的包不受影响。
          </p>
        </div>

        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] font-bold text-soft">
              包队列（{packs.length}）
              {activePack && <span className="ml-2 text-[10px] font-normal text-faint">当前：{activePack.fields.pack}</span>}
            </p>
            <p className="text-[10px] text-faint">同一时间只上传一个包，完成后自动开始下一个</p>
          </div>

          {packs.length === 0 ? (
            <p className="mt-2 rounded-[8px] border border-dashed border-line-strong bg-card px-3 py-4 text-center text-[11px] text-faint">
              还没有包任务。选好一组文件、填好字段后点「加入队列」，可以继续选择下一个包。
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {stats.map(({ pack: item, audio, failed, skipped, overall, unregistered }) => {
                const meta = STATUS_META[item.status];
                const hasCover = item.tasks.some((task) => task.kind === "cover");
                const canRetrySingle = !ACTIVE_STATUSES.includes(item.status);
                const isExpanded = detailPack?.id === item.id;
                return (
                  <li key={item.id} className="rounded-[8px] border border-success-line bg-card p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold ${meta.badge}`}>
                        {meta.label}
                      </span>
                      <span className="min-w-0 truncate text-[12px] font-semibold text-soft">{item.fields.pack}</span>
                      <span className="text-[10px] text-faint">
                        {audio} 条{hasCover ? " + 封面" : ""} · {item.fields.genre || "风格未填"} ·{" "}
                        {item.fields.bpm ? `${item.fields.bpm} BPM` : "BPM 未填"}
                        {item.fields.free === "1" ? " · 免费" : ""}
                        {item.fields.packDescription ? " · 含介绍" : ""}
                      </span>
                      <span className="ml-auto text-[11px] font-semibold text-success-ink">{overall}%</span>
                    </div>

                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle-2">
                      <div
                        className={`h-full rounded-full transition-[width] duration-200 ${
                          item.status === "failed" ? "bg-danger" : "bg-success"
                        }`}
                        style={{ width: `${overall}%` }}
                      />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {item.status === "queued" && (
                        <>
                          <ActionButton onClick={() => setPendingCancelId(item.id)}>
                            <XCircle className="size-3" />
                            取消排队
                          </ActionButton>
                          <ActionButton onClick={() => skipPack(item.id)}>
                            <SkipForward className="size-3" />
                            跳过
                          </ActionButton>
                        </>
                      )}
                      {item.status === "uploading" && (
                        <>
                          <ActionButton onClick={() => pausePack(item.id)}>
                            <Pause className="size-3" />
                            暂停
                          </ActionButton>
                          <ActionButton tone="danger" onClick={() => setPendingCancelId(item.id)}>
                            <XCircle className="size-3" />
                            取消
                          </ActionButton>
                        </>
                      )}
                      {item.status === "registering" && (
                        <ActionButton tone="danger" onClick={() => setPendingCancelId(item.id)}>
                          <XCircle className="size-3" />
                          取消
                        </ActionButton>
                      )}
                      {item.status === "paused" && (
                        <>
                          <ActionButton onClick={() => resumePack(item.id)}>
                            <Play className="size-3" />
                            继续
                          </ActionButton>
                          <ActionButton tone="danger" onClick={() => setPendingCancelId(item.id)}>
                            <XCircle className="size-3" />
                            取消
                          </ActionButton>
                        </>
                      )}
                      {item.status === "failed" && (
                        <>
                          <ActionButton onClick={() => retryPack(item.id)}>
                            <RotateCcw className="size-3" />
                            重试
                          </ActionButton>
                          <ActionButton onClick={() => skipPack(item.id)}>
                            <SkipForward className="size-3" />
                            跳过
                          </ActionButton>
                        </>
                      )}
                      {(item.status === "cancelled" || item.status === "skipped") && (
                        <ActionButton onClick={() => retryPack(item.id)}>
                          <RotateCcw className="size-3" />
                          重新上传
                        </ActionButton>
                      )}
                      <ActionButton
                        onClick={() => setExpandedId(isExpanded ? "" : item.id)}
                      >
                        {isExpanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                        {isExpanded ? "收起详情" : "详情"}
                      </ActionButton>
                      {item.status === "failed" && failed > 0 && (
                        <span className="text-[10px] font-semibold text-danger-strong">失败 {failed} 条</span>
                      )}
                      {skipped > 0 && (
                        <span className="text-[10px] font-semibold text-faint">已跳过 {skipped} 个</span>
                      )}
                      {unregistered.length > 0 && (
                        <span className="text-[10px] text-faint">待登记 {unregistered.length} 段</span>
                      )}
                    </div>

                    {pendingCancelId === item.id && (
                      <div className="mt-2 rounded-[6px] border border-danger-line bg-danger-soft p-2">
                        <p className="text-[11px] font-semibold text-danger-strong">
                          确认取消「{item.fields.pack}」？
                        </p>
                        <p className="mt-1 text-[10px] leading-relaxed text-mid">
                          取消后正在传输的文件会尽快停止，已上传成功的文件不会被自动删除：云存储直传但未登记的文件会保留在云存储，
                          不会出现在采样库（可在云存储控制台清理）；逐文件模式已成功的文件已即时入库，取消不会删除。
                          {item.status === "registering" && " 正在登记的一个批次会先完成，之后停止。"}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <ActionButton tone="danger" onClick={() => cancelPack(item.id)}>
                            确认取消
                          </ActionButton>
                          <ActionButton onClick={() => setPendingCancelId("")}>继续上传</ActionButton>
                        </div>
                      </div>
                    )}

                    {isExpanded && (
                      <div className="mt-2 rounded-[6px] border border-line-strong bg-subtle-soft p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-soft">
                            {item.status === "queued" ? "入队后可修改字段，开始上传后锁定" : "包字段（开始上传后不可改）"}
                          </p>
                          <p className="text-[10px] text-faint">
                            成功 {packStats(item).success}/{packStats(item).total}
                            {item.strategy ? ` · ${item.strategy === "cloud" ? "云存储直传" : "逐文件上传"}` : ""}
                          </p>
                        </div>

                        {item.status === "queued" ? (
                          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                            <label className="text-[10px] font-semibold text-mid">
                              包名
                              <input
                                value={item.fields.pack}
                                onChange={(event) => editQueuedFields(item.id, { pack: event.target.value })}
                                className="mt-1 h-8 w-full rounded-[5px] border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-success"
                              />
                            </label>
                            <label className="text-[10px] font-semibold text-mid">
                              风格
                              <input
                                value={item.fields.genre}
                                onChange={(event) => editQueuedFields(item.id, { genre: event.target.value })}
                                className="mt-1 h-8 w-full rounded-[5px] border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-success"
                              />
                            </label>
                            <label className="text-[10px] font-semibold text-mid">
                              BPM
                              <input
                                value={item.fields.bpm}
                                onChange={(event) => editQueuedFields(item.id, { bpm: event.target.value })}
                                className="mt-1 h-8 w-full rounded-[5px] border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-success"
                              />
                            </label>
                            <label className="flex items-end gap-1.5 pb-1 text-[10px] font-semibold text-mid">
                              <input
                                type="checkbox"
                                checked={item.fields.free === "1"}
                                onChange={(event) =>
                                  editQueuedFields(item.id, { free: event.target.checked ? "1" : "0" })
                                }
                                className="size-3.5 accent-[var(--success)]"
                              />
                              免费下载
                            </label>
                            <label className="text-[10px] font-semibold text-mid sm:col-span-2 lg:col-span-4">
                              包介绍（选填）
                              <textarea
                                value={item.fields.packDescription}
                                onChange={(event) =>
                                  editQueuedFields(item.id, { packDescription: event.target.value })
                                }
                                rows={2}
                                className="mt-1 w-full resize-y rounded-[5px] border border-line-strong bg-card px-2 py-1.5 text-[11px] font-normal leading-relaxed outline-none focus:border-success"
                              />
                            </label>
                          </div>
                        ) : (
                          <p className="mt-1 text-[10px] leading-relaxed text-faint">
                            包名：{item.fields.pack} · 风格：{item.fields.genre || "—"} · BPM：
                            {item.fields.bpm || "—"} · {item.fields.free === "1" ? "免费" : "付费"}
                            {item.fields.packDescription ? ` · 介绍：${item.fields.packDescription}` : ""}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[6px] border border-line-strong bg-card px-2 py-1.5">
                          <span className="text-[10px] font-semibold text-mid">包预览音频：</span>
                          {item.status === "queued" && item.tasks.some((task) => task.kind === "preview") ? (
                            <select
                              value={item.previewTaskId ?? ""}
                              onChange={(event) => setPackPreview(item.id, event.target.value)}
                              className="h-7 min-w-0 flex-1 rounded-[5px] border border-line-strong bg-card px-2 text-[10px] outline-none focus:border-success"
                            >
                              <option value="">不使用预览</option>
                              {item.tasks
                                .filter((task) => task.kind === "preview")
                                .map((task) => (
                                  <option key={task.id} value={task.id}>
                                    {task.entry.name}
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <span className="min-w-0 flex-1 truncate text-[10px] text-soft">
                              {item.tasks.find((task) => task.id === item.previewTaskId)?.entry.name ?? "无"}
                            </span>
                          )}
                          <span className="text-[9px] text-faint">不会登记为采样，也不占下载额度</span>
                        </div>

                        <ul className="mt-2 max-h-[260px] space-y-1 overflow-y-auto">
                          {item.tasks.map((task, index) => (
                            <li
                              key={task.id}
                              className="flex items-center gap-2 rounded-[6px] border border-success-line bg-card px-2.5 py-1.5"
                            >
                              <span className="w-6 shrink-0 text-[10px] font-mono text-faint">{index + 1}.</span>
                              <span className="min-w-0 flex-1 truncate text-[11px] text-soft">
                                {task.entry.name}
                                <span className="ml-1 text-[10px] text-faint">{formatSize(task.entry.file.size)}</span>
                                {task.kind === "cover" && (
                                  <span className="ml-1 rounded bg-success-soft px-1 text-[9px] text-success-ink">封面</span>
                                )}
                                {task.kind === "preview" && (
                                  <span className="ml-1 rounded bg-accent-soft px-1 text-[9px] text-accent-ink">
                                    包预览{task.id === item.previewTaskId ? "（已选）" : "（未选）"}
                                  </span>
                                )}
                                {task.kind === "midi" && (
                                  <span className="ml-1 rounded bg-success-soft px-1 text-[9px] text-success-ink">
                                    MIDI 包
                                  </span>
                                )}
                              </span>
                              {task.status === "pending" && <span className="text-[10px] text-faint">待上传</span>}
                              {task.status === "uploading" && (
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-accent-ink">
                                  <Loader2 className="size-3 animate-spin" />
                                  {task.progress}%
                                </span>
                              )}
                              {task.status === "success" && <CheckCircle2 className="size-3.5 text-success-ink" />}
                              {task.status === "error" && (
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-danger-strong">
                                  <AlertCircle className="size-3" />
                                  失败
                                </span>
                              )}
                              {task.status === "skipped" && (
                                <span className="text-[10px] font-semibold text-faint">已跳过</span>
                              )}
                            </li>
                          ))}
                        </ul>

                        {failed > 0 && (
                          <div className="mt-2 rounded-[6px] border border-danger-line bg-card p-2">
                            <p className="text-[11px] font-semibold text-danger-strong">失败 {failed} 个</p>
                            <ul className="mt-1 space-y-1">
                              {item.tasks
                                .filter((task) => task.status === "error")
                                .map((task) => (
                                  <li key={task.id} className="flex flex-wrap items-center gap-2">
                                    <span className="min-w-0 flex-1 text-[10px] leading-relaxed text-danger-strong">
                                      「{task.entry.name}」：{task.error || "上传失败"}
                                    </span>
                                    {!task.blocked && (
                                      <ActionButton
                                        onClick={() => retryTask(item.id, task.id)}
                                        disabled={!canRetrySingle}
                                      >
                                        <RotateCcw className="size-3" />
                                        单条重试
                                      </ActionButton>
                                    )}
                                    <ActionButton onClick={() => skipTask(item.id, task.id)}>
                                      <SkipForward className="size-3" />
                                      跳过此文件
                                    </ActionButton>
                                  </li>
                                ))}
                            </ul>
                          </div>
                        )}

                        {skipped > 0 && (
                          <div className="mt-2 rounded-[6px] border border-line-strong bg-card p-2">
                            <p className="text-[11px] font-semibold text-mid">
                              已跳过 {skipped} 个文件（不进入采样库、不占额度）
                            </p>
                            <ul className="mt-1 space-y-1">
                              {item.tasks
                                .filter(
                                  (task) =>
                                    task.status === "skipped" &&
                                    task.skipReason !== UNSELECTED_PREVIEW_REASON,
                                )
                                .map((task) => (
                                  <li key={task.id} className="text-[10px] leading-relaxed text-faint">
                                    「{task.entry.name}」：{task.skipReason || task.error || "已手动跳过"}
                                  </li>
                                ))}
                            </ul>
                          </div>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {unregistered.length > 0 && canRetrySingle && item.status !== "queued" && (
                            <ActionButton onClick={() => resubmitRegistration(item.id)}>
                              重新提交登记（{unregistered.length} 段）
                            </ActionButton>
                          )}
                          {item.justRegistered && item.justRegistered.ids.length > 0 && (
                            <ActionButton tone="danger" onClick={() => void undoRegistration(item.id)} disabled={busy}>
                              撤销本次登记（含云端文件）
                            </ActionButton>
                          )}
                        </div>

                        {item.notice && (
                          <p className="mt-2 rounded-[6px] border border-warn-line bg-warn-soft p-2 text-[10px] leading-relaxed text-warn">
                            {item.notice}
                          </p>
                        )}
                        {item.message && (
                          <p className="mt-2 text-[10px] font-semibold leading-relaxed text-success-ink">{item.message}</p>
                        )}
                        {item.error && (
                          <p className="mt-2 text-[10px] font-semibold leading-relaxed text-danger-strong">{item.error}</p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {settled && (
          <div className="mt-3 rounded-[8px] border border-success-line bg-card p-3">
            <p className="text-[12px] font-bold text-success-ink">队列已全部结束</p>
            <p className="mt-1 text-[11px] leading-relaxed text-soft">
              成功 {completedPacks.length} 个包，共 {totalSamples} 条音频；失败 {failedPacks.length} 个包
              {skippedItems.length > 0 ? `；跳过 ${skippedItems.length} 个文件` : ""}
              {inactivePacks.length > 0 ? `；另有 ${inactivePacks.length} 个包被取消或跳过` : ""}。
            </p>
            {skippedItems.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSkipped((current) => !current)}
                className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-success-ink underline"
              >
                {showSkipped ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                {showSkipped ? "收起跳过项" : "查看跳过项"}
              </button>
            )}
            {showSkipped && skippedItems.length > 0 && (
              <ul className="mt-2 max-h-[220px] space-y-1 overflow-y-auto rounded-[6px] border border-line-strong bg-subtle-soft p-2">
                {skippedItems.map((item) => (
                  <li key={item.key} className="text-[10px] leading-relaxed text-faint">
                    <span className="font-semibold text-mid">{item.pack}</span> · 「{item.name}」：{item.reason}
                  </li>
                ))}
              </ul>
            )}
            {completedPacks.length > 0 && (
              <Link href="/sounds" className="mt-1 inline-block text-[11px] font-semibold text-success-ink underline">
                去采样库查看
              </Link>
            )}
          </div>
        )}

        {message && <p className="mt-2 text-[11px] font-semibold text-success-ink">{message}</p>}
        {error && <p className="mt-2 text-[11px] font-semibold text-danger-strong">{error}</p>}

        <p className="mt-2 text-[10px] leading-relaxed text-faint">
          采样清单保存在云存储 samples/manifest.json（公开读、仅管理员可写），重新部署不会丢；音频直接放在云存储，播放走云端地址。
          <button
            type="button"
            onClick={() => void backfillWaveforms()}
            disabled={busy}
            title="仅管理员可用"
            className="ml-1 inline-flex items-center gap-1 font-semibold text-success-ink underline disabled:opacity-60"
          >
            <AdminBadge />
            补齐缺失波形
          </button>
          <button
            type="button"
            onClick={() => void normalizeKeys()}
            disabled={busy}
            title="仅管理员可用"
            className="ml-1 inline-flex items-center gap-1 font-semibold text-success-ink underline disabled:opacity-60"
          >
            <AdminBadge />
            清理无效调性
          </button>
        </p>
      </div>
    </section>
  );
}

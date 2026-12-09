"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronDown, Download, FileAudio, Upload, X } from "lucide-react";
import { inferKeyFromName } from "@/lib/sample-infer";
import { AdminBadge } from "@/components/AdminBadge";

const AUDIO_EXT = [".wav", ".mp3", ".ogg", ".flac"];

interface AudioItem {
  key: string;
  fileName: string;
  title: string;
}

function baseSlug(fileName: string) {
  return fileName
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

const fields = {
  pack: { label: "包名", hint: "展示给用户的中文名，例如「街头鼓组」" },
  slug: { label: "目录名 slug", hint: "只能用小写字母、数字和连字符，例如 street-drums" },
  genre: { label: "风格", hint: "使用英文风格名，例如 Drums / Melody / Ambient" },
  bpm: { label: "BPM", hint: "可以留空" },
  cover: { label: "封面文件名", hint: "放在同一个包目录里，例如 cover.jpg" },
};

export function AdminUpload() {
  const [pack, setPack] = useState("");
  const [slug, setSlug] = useState("");
  const [genre, setGenre] = useState("Drums");
  const [bpm, setBpm] = useState("");
  const [cover, setCover] = useState("cover.jpg");
  const [free, setFree] = useState(false);
  const [items, setItems] = useState<AudioItem[]>([]);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const slugValid = /^[a-z0-9-]+$/.test(slug);

  const manifest = useMemo(
    () => ({
      pack: pack.trim(),
      slug,
      genre: genre.trim(),
      bpm: bpm ? Number(bpm) : undefined,
      free,
      cover: cover.trim() || undefined,
      samples: items.map((item) => ({
        file: item.fileName,
        title: item.title.trim() || item.fileName,
        key: inferKeyFromName(item.title.trim() || item.fileName),
      })),
    }),
    [pack, slug, genre, bpm, free, cover, items]
  );

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    const next: AudioItem[] = [];
    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      if (!AUDIO_EXT.some((ext) => lower.endsWith(ext))) {
        setError(`不支持的文件类型：${file.name}（只接受 wav / mp3 / ogg / flac）`);
        continue;
      }
      next.push({
        key: `${file.name}-${file.size}-${file.lastModified}`,
        fileName: file.name,
        title: baseSlug(file.name) || file.name.replace(/\.[a-z0-9]+$/, ""),
      });
    }
    if (next.length > 0) {
      setItems((current) => [...current, ...next]);
      setError("");
    }
  };

  const download = () => {
    if (!pack.trim()) return setError("请填写包名");
    if (!slugValid) return setError("slug 只能用小写字母、数字和连字符");
    if (items.length === 0) return setError("请至少选择一个音频文件");

    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "manifest.json";
    link.click();
    URL.revokeObjectURL(url);
    setError("");
  };

  return (
    <section className="mx-auto max-w-[1100px] px-4 pt-5 md:px-6">
      <details className="group rounded-[12px] border border-line bg-card">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-4 md:px-5">
          <ChevronDown className="size-4 shrink-0 text-faint transition-transform group-open:rotate-180" />
          <span className="text-[13px] font-bold text-ink">离线导入（命令行批量用）</span>
          <AdminBadge />
          <span className="text-[11px] text-muted">
            生成 manifest.json，随项目文件一起入库；日常上传请用上面的统一上传面板。
          </span>
        </summary>

        <div className="border-t border-line p-4 md:p-5">
          <p className="rounded-[6px] bg-app p-2 text-[11px] leading-relaxed text-muted">
            适用场景：没有云存储写入权限、想把采样随构建一起部署，或要一次性导入整个本地采样包目录。
            流程是「生成 manifest.json → 放进项目的 imports/&lt;slug&gt;/ → 运行 npm run import:samples → 重新构建部署」。
            单个文件仍受 10MB 网关限制，大文件请用上面的在线上传。
          </p>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_360px]">
            <div className="rounded-[10px] border border-line bg-app p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["pack", pack, setPack, "text"],
                    ["slug", slug, setSlug, "text"],
                    ["genre", genre, setGenre, "text"],
                    ["bpm", bpm, setBpm, "number"],
                    ["cover", cover, setCover, "text"],
                  ] as const
                ).map(([name, value, setter, type]) => {
                  const meta = fields[name];
                  return (
                    <label key={name} className="block">
                      <span className="text-[12px] font-semibold text-soft">{meta.label}</span>
                      <input
                        type={type}
                        value={value}
                        onChange={(event) => setter(event.target.value)}
                        placeholder={meta.hint}
                        className={`mt-1 h-9 w-full rounded-[6px] border bg-card px-3 text-[13px] outline-none transition-colors focus:border-accent ${
                          name === "slug" && slug && !slugValid ? "border-danger-line" : "border-line-strong"
                        }`}
                      />
                      <span className="mt-1 block text-[11px] text-faint">{meta.hint}</span>
                    </label>
                  );
                })}
              </div>

              <label className="mt-3 flex items-center gap-2 text-[13px] text-soft">
                <input type="checkbox" checked={free} onChange={(event) => setFree(event.target.checked)} className="size-4 accent-[var(--accent)]" />
                这些采样标记为免费下载
              </label>

              <div
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  addFiles(event.dataTransfer.files);
                }}
                onClick={() => inputRef.current?.click()}
                className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-[10px] border border-dashed border-line-strong bg-subtle-soft px-4 py-8 text-center transition-colors hover:border-accent hover:bg-accent-softer"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-card text-accent-ink ring-1 ring-line">
                  <Upload className="size-5" />
                </span>
                <p className="mt-2 text-[13px] font-semibold">拖入音频，或点击选择</p>
                <p className="mt-0.5 text-[11px] text-faint">支持 wav / mp3 / ogg / flac，可一次多选</p>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".wav,.mp3,.ogg,.flac,audio/*"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
              </div>

              {error && <p className="mt-2 text-[12px] font-semibold text-danger">{error}</p>}

              <div className="mt-4 flex items-center justify-between">
                <p className="text-[12px] text-muted">已选择 {items.length} 个音频</p>
                {items.length > 0 && (
                  <button onClick={() => setItems([])} className="text-[12px] font-semibold text-muted hover:text-ink">
                    清空
                  </button>
                )}
              </div>

              <ul className="mt-2 max-h-[320px] space-y-1.5 overflow-y-auto">
                {items.map((item) => (
                  <li key={item.key} className="flex items-center gap-2 rounded-[6px] border border-line-soft bg-subtle-soft px-2.5 py-2">
                    <FileAudio className="size-4 shrink-0 text-accent-ink" />
                    <div className="min-w-0 flex-1">
                      <input
                        value={item.title}
                        onChange={(event) =>
                          setItems((current) =>
                            current.map((entry) => (entry.key === item.key ? { ...entry, title: event.target.value } : entry))
                          )
                        }
                        className="h-7 w-full rounded-[4px] border border-transparent bg-transparent px-1 text-[13px] font-semibold text-ink outline-none hover:border-line-strong focus:border-accent focus:bg-card"
                      />
                      <p className="truncate px-1 text-[11px] text-faint">{item.fileName}</p>
                    </div>
                    <button
                      onClick={() => setItems((current) => current.filter((entry) => entry.key !== item.key))}
                      aria-label={`移除 ${item.fileName}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-faint hover:bg-active hover:text-ink"
                    >
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>

              <button
                onClick={download}
                className="mt-4 flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] bg-accent text-[13px] font-bold text-white transition-colors hover:bg-accent-strong"
              >
                <Download className="size-4" />
                下载 manifest.json
              </button>
            </div>

            <aside className="space-y-3">
              <div className="rounded-[10px] border border-line bg-app p-4">
                <p className="text-[12px] font-semibold tracking-[0.12em] text-faint">入库步骤</p>
                <ol className="mt-2 space-y-2 text-[12.5px] leading-relaxed text-soft">
                  <li>1. 下载本页生成的 manifest.json</li>
                  <li>
                    2. 在项目里新建{" "}
                    <code className="rounded bg-subtle-2 px-1 py-0.5 text-[11px]">imports/{slug || "<slug>"}/</code>
                    ，放入 manifest.json、音频与封面
                  </li>
                  <li>
                    3. 运行 <code className="rounded bg-subtle-2 px-1 py-0.5 text-[11px]">npm run import:samples</code>
                  </li>
                  <li>
                    4. <code className="rounded bg-subtle-2 px-1 py-0.5 text-[11px]">npm run build</code> 后重新部署
                  </li>
                </ol>
                <p className="mt-3 rounded-[6px] bg-card p-2 text-[11px] leading-relaxed text-muted">
                  整包批量导入：npm run import:packs -- &quot;D:\采样包目录&quot;，每个子文件夹算一个包，之后同样跑 import:samples。
                </p>
                <p className="mt-2 rounded-[6px] bg-card p-2 text-[11px] leading-relaxed text-muted">
                  采样 id 由 slug + 文件名生成，文件名重复会自动加序号。
                </p>
              </div>

              <div className="rounded-[10px] border border-line bg-app p-4">
                <p className="text-[12px] font-semibold tracking-[0.12em] text-faint">manifest 预览</p>
                <pre className="mt-2 max-h-[360px] overflow-auto rounded-[6px] bg-code p-3 text-[11px] leading-relaxed text-code-text">
                  {JSON.stringify(manifest, null, 2)}
                </pre>
              </div>
            </aside>
          </div>
        </div>
      </details>
    </section>
  );
}

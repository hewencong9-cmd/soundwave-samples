"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, FileAudio, LogOut, Upload, X } from "lucide-react";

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
  genre: { label: "风格", hint: "例如 鼓组 / 旋律 / 氛围" },
  bpm: { label: "BPM", hint: "可以留空" },
  key: { label: "调性", hint: "例如 C 小调 / 无调性" },
  cover: { label: "封面文件名", hint: "放在同一个包目录里，例如 cover.jpg" },
};

export function AdminUpload() {
  const router = useRouter();
  const [pack, setPack] = useState("");
  const [slug, setSlug] = useState("");
  const [genre, setGenre] = useState("鼓组");
  const [bpm, setBpm] = useState("");
  const [key, setKey] = useState("");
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
      key: key.trim() || undefined,
      free,
      cover: cover.trim() || undefined,
      samples: items.map((item) => ({ file: item.fileName, title: item.title.trim() || item.fileName })),
    }),
    [pack, slug, genre, bpm, key, free, cover, items]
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

  const exitAdmin = async () => {
    await fetch("/api/admin/session", { method: "DELETE" });
    router.refresh();
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-16 pt-5 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.16em] text-[#1d4ed8]">管理员</p>
          <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.04em] md:text-[34px]">上传采样</h1>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-[#74747d]">
            选择音频后自动生成 <code className="rounded bg-[#f0f0f3] px-1 py-0.5 text-[12px]">manifest.json</code>。
            把它和音频、封面一起放进项目的 <code className="rounded bg-[#f0f0f3] px-1 py-0.5 text-[12px]">imports/&lt;slug&gt;/</code>，再运行
            <code className="ml-1 rounded bg-[#f0f0f3] px-1 py-0.5 text-[12px]">npm run import:samples</code> 即可入库。
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/sounds" className="text-[13px] font-semibold text-[#1d4ed8] hover:underline">
            返回采样库
          </Link>
          <button onClick={exitAdmin} className="flex items-center gap-1 text-[13px] font-semibold text-[#74747d] hover:text-[#0b0b0f]">
            <LogOut className="size-3.5" />
            退出管理
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="rounded-[10px] border border-[#e6e6ea] bg-white p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["pack", pack, setPack, "text"],
                ["slug", slug, setSlug, "text"],
                ["genre", genre, setGenre, "text"],
                ["bpm", bpm, setBpm, "number"],
                ["key", key, setKey, "text"],
                ["cover", cover, setCover, "text"],
              ] as const
            ).map(([name, value, setter, type]) => {
              const meta = fields[name];
              return (
                <label key={name} className="block">
                  <span className="text-[12px] font-semibold text-[#3f3f46]">{meta.label}</span>
                  <input
                    type={type}
                    value={value}
                    onChange={(event) => setter(event.target.value)}
                    placeholder={meta.hint}
                    className={`mt-1 h-9 w-full rounded-[6px] border bg-white px-3 text-[13px] outline-none transition-colors focus:border-[#2563eb] ${
                      name === "slug" && slug && !slugValid ? "border-[#dc2626]" : "border-[#e0e0e5]"
                    }`}
                  />
                  <span className="mt-1 block text-[11px] text-[#9a9aa3]">{meta.hint}</span>
                </label>
              );
            })}
          </div>

          <label className="mt-3 flex items-center gap-2 text-[13px] text-[#3f3f46]">
            <input type="checkbox" checked={free} onChange={(event) => setFree(event.target.checked)} className="size-4 accent-[#2563eb]" />
            这些采样标记为免费下载
          </label>

          <div
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              addFiles(event.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-[10px] border border-dashed border-[#d8d8de] bg-[#fafafb] px-4 py-8 text-center transition-colors hover:border-[#2563eb] hover:bg-[#f5f8ff]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#1d4ed8] ring-1 ring-[#e6e6ea]">
              <Upload className="size-5" />
            </span>
            <p className="mt-2 text-[13px] font-semibold">拖入音频，或点击选择</p>
            <p className="mt-0.5 text-[11px] text-[#9a9aa3]">支持 wav / mp3 / ogg / flac，可一次多选</p>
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

          {error && <p className="mt-2 text-[12px] font-semibold text-[#dc2626]">{error}</p>}

          <div className="mt-4 flex items-center justify-between">
            <p className="text-[12px] text-[#74747d]">已选择 {items.length} 个音频</p>
            {items.length > 0 && (
              <button onClick={() => setItems([])} className="text-[12px] font-semibold text-[#74747d] hover:text-[#0b0b0f]">
                清空
              </button>
            )}
          </div>

          <ul className="mt-2 max-h-[320px] space-y-1.5 overflow-y-auto">
            {items.map((item) => (
              <li key={item.key} className="flex items-center gap-2 rounded-[6px] border border-[#ececf0] bg-[#fafafb] px-2.5 py-2">
                <FileAudio className="size-4 shrink-0 text-[#1d4ed8]" />
                <div className="min-w-0 flex-1">
                  <input
                    value={item.title}
                    onChange={(event) =>
                      setItems((current) =>
                        current.map((entry) => (entry.key === item.key ? { ...entry, title: event.target.value } : entry))
                      )
                    }
                    className="h-7 w-full rounded-[4px] border border-transparent bg-transparent px-1 text-[13px] font-semibold text-[#0b0b0f] outline-none hover:border-[#e0e0e5] focus:border-[#2563eb] focus:bg-white"
                  />
                  <p className="truncate px-1 text-[11px] text-[#9a9aa3]">{item.fileName}</p>
                </div>
                <button
                  onClick={() => setItems((current) => current.filter((entry) => entry.key !== item.key))}
                  aria-label={`移除 ${item.fileName}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[#9a9aa3] hover:bg-[#efeff2] hover:text-[#0b0b0f]"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>

          <button
            onClick={download}
            className="mt-4 flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] bg-[#2563eb] text-[13px] font-bold text-white transition-colors hover:bg-[#1d4ed8]"
          >
            <Download className="size-4" />
            下载 manifest.json
          </button>
        </div>

        <aside className="space-y-3">
          <div className="rounded-[10px] border border-[#e6e6ea] bg-white p-4">
            <p className="text-[12px] font-semibold tracking-[0.12em] text-[#9a9aa3]">入库步骤</p>
            <ol className="mt-2 space-y-2 text-[12.5px] leading-relaxed text-[#3f3f46]">
              <li>1. 下载本页生成的 manifest.json</li>
              <li>
                2. 在项目里新建{" "}
                <code className="rounded bg-[#f0f0f3] px-1 py-0.5 text-[11px]">imports/{slug || "<slug>"}/</code>
                ，放入 manifest.json、音频与封面
              </li>
              <li>
                3. 运行 <code className="rounded bg-[#f0f0f3] px-1 py-0.5 text-[11px]">npm run import:samples</code>
              </li>
              <li>
                4. <code className="rounded bg-[#f0f0f3] px-1 py-0.5 text-[11px]">npm run build</code> 后重新部署
              </li>
            </ol>
            <p className="mt-3 rounded-[6px] bg-[#f8f9fb] p-2 text-[11px] leading-relaxed text-[#74747d]">
              整包批量导入：npm run import:packs -- &quot;D:\采样包目录&quot;，每个子文件夹算一个包，之后同样跑 import:samples。
            </p>
            <p className="mt-2 rounded-[6px] bg-[#f8f9fb] p-2 text-[11px] leading-relaxed text-[#74747d]">
              采样 id 由 slug + 文件名生成，文件名重复会自动加序号。
            </p>
          </div>

          <div className="rounded-[10px] border border-[#e6e6ea] bg-white p-4">
            <p className="text-[12px] font-semibold tracking-[0.12em] text-[#9a9aa3]">manifest 预览</p>
            <pre className="mt-2 max-h-[360px] overflow-auto rounded-[6px] bg-[#0b0b0f] p-3 text-[11px] leading-relaxed text-[#d7d7de]">
              {JSON.stringify(manifest, null, 2)}
            </pre>
          </div>
        </aside>
      </div>
    </div>
  );
}

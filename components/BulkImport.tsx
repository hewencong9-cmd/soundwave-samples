"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { FileArchive, FolderOpen, Loader2, UploadCloud } from "lucide-react";

interface DirectoryHandle {
  kind: "file" | "directory";
  name: string;
  values(): AsyncIterable<DirectoryHandle>;
  getFile(): Promise<File>;
}

export function BulkImport() {
  const zipRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [pack, setPack] = useState("");
  const [slug, setSlug] = useState("");
  const [genre, setGenre] = useState("");
  const [bpm, setBpm] = useState("");
  const [key, setKey] = useState("");
  const [free, setFree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const upload = async (zip: File | null, files: Array<{ file: File; name: string }> = [], folderName = "") => {
    if (!zip && files.length === 0) {
      setError("没有选择文件，请重新选择包含音频的文件夹");
      return;
    }
    setBusy(true);
    setError("");
    setMessage(files.length > 0 ? `正在导入 ${files.length} 个文件…` : "正在读取压缩包…");
    try {
      const form = new FormData();
      if (zip) {
        form.append("zip", zip);
      } else {
        for (const entry of files) {
          form.append("files", entry.file, entry.file.name);
        }
        form.append("folderName", folderName);
      }
      form.append("pack", pack);
      form.append("slug", slug);
      form.append("genre", genre);
      form.append("bpm", bpm);
      form.append("key", key);
      form.append("free", free ? "1" : "0");

      const response = await fetch("/api/admin/import", { method: "POST", body: form });
      const payload = (await response.json()) as { ok?: boolean; imported?: number; error?: string };
      if (!response.ok || !payload.ok) throw new Error(payload.error || "导入失败");
      setMessage(`已导入 ${payload.imported ?? 0} 段采样，刷新采样库即可看到。`);
      setPack("");
      setSlug("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "导入失败，请稍后再试");
    } finally {
      setBusy(false);
    }
  };

  const pickFolder = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: () => Promise<DirectoryHandle> }).showDirectoryPicker;
    if (!picker) {
      folderRef.current?.setAttribute("webkitdirectory", "");
      folderRef.current?.setAttribute("directory", "");
      folderRef.current?.click();
      return;
    }
    try {
      const root = await picker();
      setError("");
      setMessage(`正在读取文件夹「${root.name}」…`);
      const collected: Array<{ file: File; name: string }> = [];
      const walk = async (handle: DirectoryHandle, prefix: string) => {
        for await (const entry of handle.values()) {
          if (entry.kind === "file") {
            collected.push({ file: await entry.getFile(), name: `${prefix}${entry.name}` });
          } else {
            await walk(entry, `${prefix}${entry.name}/`);
          }
        }
      };
      await walk(root, "");
      if (collected.length === 0) {
        setMessage("");
        setError("这个文件夹里没有找到文件，请选择包含音频的文件夹");
        return;
      }
      await upload(null, collected, root.name);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(caught instanceof Error ? caught.message : "无法读取文件夹");
    }
  };

  const onFolderInput = (files: FileList | null) => {
    if (!files || files.length === 0) {
      setError("没有选择文件夹或文件夹为空");
      return;
    }
    const first = files[0] as File & { webkitRelativePath?: string };
    const folderName = first.webkitRelativePath?.split("/")[0] || "";
    const entries = Array.from(files).map((file) => ({
      file,
      name: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
    void upload(null, entries, folderName);
  };

  return (
    <section className="mx-auto max-w-[1100px] px-4 pt-5 md:px-6">
      <div className="rounded-[12px] border border-[#cbd9ff] bg-[#f5f8ff] p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] text-[#1d4ed8]">一键导入</p>
            <h2 className="mt-1 text-[20px] font-bold tracking-[-0.03em]">导入压缩包或文件夹</h2>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-[#5f5f68]">
              选择 ZIP 或整个采样文件夹，系统会自动识别音频和封面并写入采样库。支持 wav / mp3 / ogg / flac；RAR / 7z 需要先解压成音频文件，不能直接改后缀。
            </p>
            <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-[#8a8a93]">
              Windows 文件夹窗口里，先单击文件夹让它高亮，底部「文件夹」输入框出现名称后，再点「选择文件夹」；如果底部是空的，点按钮不会导入。窗口只显示子文件夹，不显示音频文件是正常的。
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => zipRef.current?.click()}
              disabled={busy}
              className="flex h-9 items-center gap-1.5 rounded-[6px] bg-[#2563eb] px-3 text-[12px] font-bold text-white hover:bg-[#1d4ed8] disabled:opacity-60"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <FileArchive className="size-4" />}
              选择 ZIP
            </button>
            <button
              type="button"
              onClick={() => void pickFolder()}
              disabled={busy}
              className="flex h-9 items-center gap-1.5 rounded-[6px] border border-[#cbd9ff] bg-white px-3 text-[12px] font-semibold text-[#1d4ed8] hover:border-[#2563eb] disabled:opacity-60"
            >
              <FolderOpen className="size-4" />
              选择文件夹
            </button>
          </div>
        </div>

        <input
          ref={zipRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            event.target.value = "";
            void upload(file);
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
            onFolderInput(files);
          }}
        />

        <div
          className="mt-4 flex flex-col items-center justify-center rounded-[8px] border border-dashed border-[#cbd9ff] bg-white/70 px-4 py-5 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            if (file && file.name.toLowerCase().endsWith(".zip")) void upload(file);
          }}
        >
          <UploadCloud className="size-5 text-[#1d4ed8]" />
          <p className="mt-1 text-[11px] text-[#5f5f68]">也可以把 ZIP 拖到这里</p>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <label className="text-[10px] font-semibold text-[#5f5f68]">
            包名
            <input value={pack} onChange={(event) => setPack(event.target.value)} placeholder="例如：街头鼓组" className="mt-1 h-8 w-full rounded-[5px] border border-[#d8d8e2] bg-white px-2 text-[11px] outline-none focus:border-[#2563eb]" />
          </label>
          <label className="text-[10px] font-semibold text-[#5f5f68]">
            目录 slug
            <input value={slug} onChange={(event) => setSlug(event.target.value)} placeholder="street-drums" className="mt-1 h-8 w-full rounded-[5px] border border-[#d8d8e2] bg-white px-2 text-[11px] outline-none focus:border-[#2563eb]" />
          </label>
          <label className="text-[10px] font-semibold text-[#5f5f68]">
            风格
            <input value={genre} onChange={(event) => setGenre(event.target.value)} placeholder="鼓组" className="mt-1 h-8 w-full rounded-[5px] border border-[#d8d8e2] bg-white px-2 text-[11px] outline-none focus:border-[#2563eb]" />
          </label>
          <label className="text-[10px] font-semibold text-[#5f5f68]">
            BPM
            <input value={bpm} onChange={(event) => setBpm(event.target.value)} placeholder="74" className="mt-1 h-8 w-full rounded-[5px] border border-[#d8d8e2] bg-white px-2 text-[11px] outline-none focus:border-[#2563eb]" />
          </label>
          <label className="text-[10px] font-semibold text-[#5f5f68]">
            调性
            <input value={key} onChange={(event) => setKey(event.target.value)} placeholder="小调" className="mt-1 h-8 w-full rounded-[5px] border border-[#d8d8e2] bg-white px-2 text-[11px] outline-none focus:border-[#2563eb]" />
          </label>
          <label className="flex items-end gap-1.5 pb-1 text-[10px] font-semibold text-[#5f5f68]">
            <input type="checkbox" checked={free} onChange={(event) => setFree(event.target.checked)} className="size-3.5 accent-[#2563eb]" />
            免费下载
          </label>
        </div>

        {message && <p className="mt-3 text-[11px] font-semibold text-[#047857]">{message} <Link href="/sounds" className="underline">去采样库查看</Link></p>}
        {error && <p className="mt-3 text-[11px] font-semibold text-[#b91c1c]">{error}</p>}
        <p className="mt-2 text-[10px] leading-relaxed text-[#8a8a93]">
          如果服务器是只读部署，写入会失败；这种情况请使用下方 manifest 流程或改接 CloudBase 存储。
        </p>
      </div>
    </section>
  );
}

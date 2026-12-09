"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, RotateCcw, X } from "lucide-react";
import { getCloudbaseApp } from "@/lib/cloudbase/client";
import { publicUrlFromFileID, writeManifest } from "@/lib/client-manifest";
import { extOf, slugifyClient } from "@/lib/client-files";
import type { Sample } from "@/lib/data";
import { AdminBadge } from "@/components/AdminBadge";

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXT = /^\.(jpe?g|png|webp)$/i;

interface ManifestSample {
  pack?: string;
  imageUrl?: string;
  previousImageUrl?: string;
  [key: string]: unknown;
}

interface PackCoverButtonProps {
  pack: string;
  samples: Sample[];
  /** 当前实际显示的封面（含本次会话内刚替换的） */
  currentCover: string;
  onUpdated: (url: string) => void;
}

/** 从音频/封面地址里取云存储中的包 slug，取不到时用包名生成 */
function packSlug(pack: string, samples: Sample[]): string {
  for (const sample of samples) {
    for (const url of [sample.audioUrl, sample.imageUrl]) {
      const match = /\/samples\/(?:audio|covers)\/([^/]+)\//.exec(url ?? "");
      if (match) return decodeURIComponent(match[1]);
    }
  }
  return slugifyClient(pack) || `pack-${Date.now().toString(36)}`;
}

async function loadManifest(): Promise<ManifestSample[]> {
  const response = await fetch("/api/admin/manifest", { cache: "no-store" });
  if (response.status === 401 || response.status === 403) throw new Error("admin-session-expired");
  if (!response.ok) throw new Error("manifest-unavailable");
  const payload = (await response.json()) as { manifest?: ManifestSample[] };
  if (!Array.isArray(payload.manifest) || payload.manifest.length === 0) throw new Error("manifest-unavailable");
  return payload.manifest;
}

function fileIDFromPublicUrl(url: string): string | null {
  const match = /^https:\/\/([^/]+)\.tcb\.qcloud\.la\/(.+)$/.exec(url);
  const env = process.env.NEXT_PUBLIC_CLOUDBASE_ENV ?? "";
  if (!match || !env) return null;
  const path = match[2].split("/").map((part) => decodeURIComponent(part)).join("/");
  return `cloud://${env}.${match[1]}/${path}`;
}

/** 回退时清掉刚换上的封面文件（旧封面文件始终保留） */
async function deleteReplacedCover(url: string): Promise<void> {
  const fileID = fileIDFromPublicUrl(url);
  if (!fileID || !fileID.includes("/samples/covers/")) return;
  try {
    const app = getCloudbaseApp() as unknown as { deleteFile?: (args: { fileList: string[] }) => Promise<unknown> };
    await app.deleteFile?.({ fileList: [fileID] });
  } catch {
    // 删除失败不影响回退结果，文件仍保留在云存储
  }
}

function describeError(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught ?? "");
  if (raw === "admin-session-expired") return "管理员登录已过期，请重新登录后再试。";
  if (raw === "manifest-unavailable") return "无法读取云端采样清单，请稍后重试。";
  if (raw === "invalid-file-id") return "云存储返回的文件地址无法识别，请重试。";
  if (raw === "admin-write-denied") return "没有写入云存储的权限：请确认当前账号是管理员，且存储安全规则允许写入。";
  if (/permission|denied|forbidden|unauthori[sz]ed|403|401|acl|security|rule/i.test(raw)) {
    return "没有写入云存储的权限：请确认当前账号是管理员，且存储安全规则允许写入。";
  }
  if (/network|timeout|failed to fetch|load failed|abort|offline/i.test(raw)) {
    return "网络中断，封面没有上传成功，请检查网络后重试。";
  }
  return "封面替换失败，请稍后重试；若反复失败，请检查云存储权限配置。";
}

export function PackCoverButton({ pack, samples, currentCover, onUpdated }: PackCoverButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [localPrevious, setLocalPrevious] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const previousCover = localPrevious ?? samples.find((sample) => sample.previousImageUrl)?.previousImageUrl ?? null;

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const close = (force = false) => {
    if (busy && !force) return;
    setPreview(null);
    setFile(null);
    setOpen(false);
    setError("");
    setStatus("");
  };

  const pick = (picked: File | null) => {
    setError("");
    setStatus("");
    if (!picked) return;
    const ext = extOf(picked.name);
    const typeOk = ["image/jpeg", "image/png", "image/webp"].includes(picked.type);
    if (!ALLOWED_EXT.test(ext) || (!typeOk && picked.type !== "")) {
      setFile(null);
      setPreview(null);
      setError("只支持 JPG / PNG / WebP 图片，请重新选择。");
      setOpen(true);
      return;
    }
    if (picked.size > MAX_COVER_BYTES) {
      setFile(null);
      setPreview(null);
      setError(`封面不能超过 5MB，当前 ${(picked.size / 1024 / 1024).toFixed(1)}MB。`);
      setOpen(true);
      return;
    }
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
    setOpen(true);
  };

  const upload = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    setStatus("正在上传封面…");
    try {
      const slug = packSlug(pack, samples);
      const ext = extOf(file.name) || ".jpg";
      const cloudPath = `samples/covers/${slug}/cover-${Date.now()}${ext}`;
      const result = await getCloudbaseApp().uploadFile({
        cloudPath,
        filePath: file,
        headers: { "Content-Type": file.type || "image/jpeg" },
      });
      const nextUrl = publicUrlFromFileID(result.fileID);
      if (!nextUrl) throw new Error("invalid-file-id");

      setStatus("正在更新云端清单…");
      const manifest = await loadManifest();
      let changed = false;
      let previousUrl = "";
      const next = manifest.map((item) => {
        if (!item || item.pack !== pack) return item;
        changed = true;
        if (!previousUrl && typeof item.imageUrl === "string") previousUrl = item.imageUrl;
        return { ...item, previousImageUrl: item.imageUrl, imageUrl: nextUrl };
      });
      if (!changed) throw new Error("manifest-unavailable");
      await writeManifest(next);

      setLocalPrevious(previousUrl || null);
      onUpdated(nextUrl);
      setBusy(false);
      close(true);
    } catch (caught) {
      setStatus("");
      setError(describeError(caught));
      setBusy(false);
    }
  };

  const rollback = async () => {
    if (!previousCover || busy) return;
    if (!window.confirm("确定恢复上一张封面吗？当前封面文件仍会保留在云存储中。")) return;
    setBusy(true);
    setError("");
    setStatus("正在恢复上一张封面…");
    try {
      const manifest = await loadManifest();
      let changed = false;
      const next = manifest.map((item) => {
        if (!item || item.pack !== pack) return item;
        changed = true;
        return { ...item, imageUrl: previousCover, previousImageUrl: undefined };
      });
      if (!changed) throw new Error("manifest-unavailable");
      await writeManifest(next);
      if (currentCover !== previousCover) await deleteReplacedCover(currentCover);
      setLocalPrevious(null);
      onUpdated(previousCover);
      setBusy(false);
      close(true);
    } catch (caught) {
      setStatus("");
      setError(describeError(caught));
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => {
          pick(event.target.files?.[0] ?? null);
          event.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        title="仅管理员可用"
        className="flex h-10 items-center gap-2 rounded-[6px] border border-line-strong px-4 text-[12px] font-semibold text-soft hover:border-accent hover:text-ink"
      >
        <ImagePlus className="size-4" />
        <AdminBadge />
        换封面
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/40 p-4" onClick={() => close()}>
          <div
            className="w-full max-w-[360px] rounded-[10px] border border-line bg-card p-4 shadow-[0_24px_60px_rgba(9,9,14,0.28)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-ink">替换「{pack}」封面</h3>
              <button
                type="button"
                onClick={() => close()}
                disabled={busy}
                aria-label="关闭"
                className="flex size-7 items-center justify-center rounded-[5px] text-faint hover:bg-subtle hover:text-ink disabled:opacity-40"
              >
                <X className="size-4" />
              </button>
            </div>

            {preview ? (
              <div className="mt-3">
                <div className="relative mx-auto aspect-square w-full max-w-[240px] overflow-hidden rounded-[8px] border border-line">
                  {/* 本地预览，使用对象 URL */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview} alt="封面预览" className="absolute inset-0 h-full w-full object-cover" />
                </div>
                <p className="mt-2 text-center text-[11px] text-muted">预览为 1:1 居中裁切，与站点封面显示比例一致。</p>
              </div>
            ) : (
              <p className="mt-3 rounded-[6px] bg-subtle-soft px-3 py-2 text-[12px] text-muted">
                请选择一张本地图片，支持 JPG / PNG / WebP，单张不超过 5MB。
              </p>
            )}

            {!preview && (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={busy}
                className="mt-2 h-9 w-full rounded-[6px] border border-dashed border-line-hover text-[12px] font-semibold text-soft hover:border-accent hover:text-accent-ink disabled:opacity-50"
              >
                选择图片
              </button>
            )}

            {error && <p className="mt-3 rounded-[6px] bg-danger-soft px-3 py-2 text-[12px] font-medium text-danger">{error}</p>}
            {status && !error && <p className="mt-3 text-[12px] text-accent-ink">{status}</p>}

            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => close()}
                disabled={busy}
                className="h-9 flex-1 rounded-[6px] border border-line-strong text-[12px] font-semibold text-soft hover:border-line-hover disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={upload}
                disabled={!file || busy}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-accent text-[12px] font-bold text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                上传封面
              </button>
            </div>

            {previousCover && (
              <button
                type="button"
                onClick={rollback}
                disabled={busy}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[6px] py-1.5 text-[11px] font-semibold text-muted hover:bg-subtle-soft hover:text-ink disabled:opacity-50"
              >
                <RotateCcw className="size-3" />
                恢复上一张封面
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

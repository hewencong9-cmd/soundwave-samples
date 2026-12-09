"use client";

import { useState } from "react";
import { Loader2, Pencil, X } from "lucide-react";
import { writeManifest } from "@/lib/client-manifest";
import { AdminBadge } from "@/components/AdminBadge";

interface ManifestSample {
  pack?: string;
  packDescription?: string;
  [key: string]: unknown;
}

interface PackDescriptionButtonProps {
  pack: string;
  /** 当前已保存的介绍；为空表示使用默认介绍 */
  current: string;
  onUpdated: (description: string) => void;
}

async function loadManifest(): Promise<ManifestSample[]> {
  const response = await fetch("/api/admin/manifest", { cache: "no-store" });
  if (response.status === 401 || response.status === 403) throw new Error("admin-session-expired");
  if (!response.ok) throw new Error("manifest-unavailable");
  const payload = (await response.json()) as { manifest?: ManifestSample[] };
  if (!Array.isArray(payload.manifest) || payload.manifest.length === 0) throw new Error("manifest-unavailable");
  return payload.manifest;
}

function describeError(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught ?? "");
  if (raw === "admin-session-expired") return "管理员登录已过期，请重新登录后再试。";
  if (raw === "manifest-unavailable") return "无法读取云端采样清单，请稍后重试。";
  if (/permission|denied|forbidden|unauthori[sz]ed|403|401|acl|security|rule/i.test(raw)) {
    return "没有写入云存储的权限：请确认当前账号是管理员，且存储安全规则允许写入。";
  }
  if (/network|timeout|failed to fetch|load failed|abort|offline/i.test(raw)) {
    return "网络中断，介绍没有保存成功，请检查网络后重试。";
  }
  return "介绍保存失败，请稍后重试；若反复失败，请检查云存储权限配置。";
}

export function PackDescriptionButton({ pack, current, onUpdated }: PackDescriptionButtonProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const start = () => {
    if (busy) return;
    setValue(current);
    setError("");
    setStatus("");
    setOpen(true);
  };

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError("");
    setStatus("");
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("正在更新云端清单…");
    try {
      const manifest = await loadManifest();
      let changed = false;
      const next = manifest.map((item) => {
        if (!item || item.pack !== pack) return item;
        changed = true;
        return { ...item, packDescription: value.trim() || undefined };
      });
      if (!changed) throw new Error("manifest-unavailable");
      await writeManifest(next);
      onUpdated(value.trim());
      setBusy(false);
      setOpen(false);
    } catch (caught) {
      setStatus("");
      setError(describeError(caught));
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={start}
        title="仅管理员可用"
        className="flex h-10 items-center gap-2 rounded-[6px] border border-line-strong px-4 text-[12px] font-semibold text-soft hover:border-accent hover:text-ink"
      >
        <Pencil className="size-4" />
        <AdminBadge />
        编辑介绍
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/40 p-4" onClick={close}>
          <div
            className="w-full max-w-[520px] rounded-[10px] border border-line bg-card p-4 shadow-[0_24px_60px_rgba(9,9,14,0.28)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-ink">编辑「{pack}」介绍</h3>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                aria-label="关闭"
                className="flex size-7 items-center justify-center rounded-[5px] text-faint hover:bg-subtle hover:text-ink disabled:opacity-40"
              >
                <X className="size-4" />
              </button>
            </div>

            <label className="mt-3 block text-[11px] font-semibold text-mid">
              包介绍
              <textarea
                value={value}
                onChange={(event) => setValue(event.target.value)}
                disabled={busy}
                rows={5}
                autoFocus
                placeholder="填写后显示在采样包详情页；留空保存则恢复默认介绍。"
                className="mt-1 w-full resize-y rounded-[6px] border border-line-strong bg-card px-3 py-2 text-[12px] font-normal leading-relaxed outline-none focus:border-accent disabled:bg-subtle"
              />
            </label>
            <p className="mt-1 text-[10px] text-faint">会写入云端 samples/manifest.json，作用于这个采样包的全部采样。</p>

            {error && <p className="mt-3 rounded-[6px] bg-danger-soft px-3 py-2 text-[12px] font-medium text-danger">{error}</p>}
            {status && !error && <p className="mt-3 text-[12px] text-accent-ink">{status}</p>}

            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="h-9 flex-1 rounded-[6px] border border-line-strong text-[12px] font-semibold text-soft hover:border-line-hover disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={save}
                disabled={busy}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-accent text-[12px] font-bold text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                保存介绍
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

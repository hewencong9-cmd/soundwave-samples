"use client";

import { useState } from "react";
import { Loader2, Pencil, X } from "lucide-react";
import { AdminBadge } from "@/components/AdminBadge";
import { waitForManifest, writeManifest } from "@/lib/client-manifest";
import { matchesRename } from "@/lib/pack-field-diff";
import type { ImportedSample } from "@/lib/import-store";

interface PackRenameButtonProps {
  /** 当前包名 */
  pack: string;
}

function describeError(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught ?? "");
  if (raw === "admin-session-expired") return "管理员登录已过期，请重新登录后再试。";
  if (/network|timeout|failed to fetch|load failed|abort|offline/i.test(raw)) {
    return "网络中断，包名没有保存成功，请检查网络后重试。";
  }
  return raw || "改名失败，请稍后重试。";
}

/** 管理员在包详情页修改整包名称；保存后跳转到新包名的详情页 */
export function PackRenameButton({ pack }: PackRenameButtonProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(pack);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const start = () => {
    if (busy) return;
    setValue(pack);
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
    const nextName = value.trim();
    if (!nextName) {
      setError("新包名不能为空。");
      return;
    }
    if (nextName === pack) {
      setError("新包名与当前包名相同，无需修改。");
      return;
    }

    setBusy(true);
    setError("");
    setStatus("正在读取最新清单并备份…");
    try {
      const response = await fetch("/api/admin/packs/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ pack, newName: nextName }),
      });
      if (response.status === 401 || response.status === 403) throw new Error("admin-session-expired");
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        updated?: number;
        backupPath?: string;
        backup?: unknown[];
        manifest?: unknown[];
      };
      if (!response.ok || !payload.ok) throw new Error(payload.error || "改名失败，请稍后重试。");

      if (!Array.isArray(payload.backup) || !Array.isArray(payload.manifest) || !payload.backupPath) {
        throw new Error("接口没有返回可写回的采样清单，已中止改名，未做任何改动。");
      }

      const before = payload.backup as ImportedSample[];
      const next = payload.manifest as ImportedSample[];

      // 写回顺序：先备份，再写主清单；都由当前管理员浏览器用 CloudBase 登录态完成
      setStatus("正在写入云端清单…");
      await writeManifest(before, payload.backupPath);
      await writeManifest(next);

      setStatus("正在回读核对字段…");
      const verified = await waitForManifest((latest) =>
        matchesRename(before, latest as ImportedSample[], pack, nextName)
      );
      if (!verified) {
        setStatus("");
        setError(
          `云端清单已写入，但回读核对未通过（可能 CDN 缓存尚未刷新）。` +
            `目标包 ${payload.updated ?? 0} 条记录已提交改名，备份：${payload.backupPath}。请稍后刷新页面确认。`
        );
        setBusy(false);
        return;
      }

      setStatus(`已更新 ${payload.updated ?? 0} 条记录，正在打开新的包详情…`);
      window.location.assign(`/sounds?pack=${encodeURIComponent(nextName)}`);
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
        改包名
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/40 p-4" onClick={close}>
          <div
            className="w-full max-w-[520px] rounded-[10px] border border-line bg-card p-4 shadow-[0_24px_60px_rgba(9,9,14,0.28)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-ink">修改「{pack}」的包名</h3>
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
              新包名
              <input
                value={value}
                onChange={(event) => setValue(event.target.value)}
                disabled={busy}
                autoFocus
                maxLength={80}
                placeholder="输入新的整包名称"
                className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[12px] font-normal outline-none focus:border-accent disabled:bg-subtle"
              />
            </label>
            <p className="mt-2 rounded-[6px] bg-subtle-soft px-3 py-2 text-[11px] leading-relaxed text-muted">
              改名只更新云端清单里的包名字段，这个包下所有记录会统一换成新名字；音频、封面和存储路径都不会移动。
              保存前会先拉取线上最新清单并备份，旧包名链接将不再可用。
            </p>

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
                保存新包名
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

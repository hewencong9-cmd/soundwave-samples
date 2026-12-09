"use client";

import { useState } from "react";
import { Loader2, Unlock, X } from "lucide-react";
import { AdminBadge } from "@/components/AdminBadge";
import { waitForManifest, writeManifest } from "@/lib/client-manifest";
import { matchesPatch } from "@/lib/pack-field-diff";
import type { ImportedSample } from "@/lib/import-store";

interface PackAccessButtonProps {
  /** 当前包名 */
  pack: string;
  /** 包内采样条数 */
  total: number;
  /** 当前免费条数 */
  freeCount: number;
}

type Target = "free" | "member";

function describeError(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught ?? "");
  if (raw === "admin-session-expired") return "管理员登录已过期，请重新登录后再试。";
  if (/network|timeout|failed to fetch|load failed|abort|offline/i.test(raw)) {
    return "网络中断，免费/会员设置没有保存成功，请检查网络后重试。";
  }
  return raw || "修改免费/会员设置失败，请稍后重试。";
}

/** 管理员在包详情页把整包采样在「免费」和「会员专享」之间切换 */
export function PackAccessButton({ pack, total, freeCount }: PackAccessButtonProps) {
  const allFree = total > 0 && freeCount >= total;
  const stateShort = allFree ? "免费" : freeCount === 0 ? "会员" : "混合";
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target>("member");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const start = () => {
    if (busy) return;
    setTarget(allFree ? "member" : "free");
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
    if (target === "free" && allFree) {
      setError("这个包当前已经是全部免费，无需修改。");
      return;
    }
    if (target === "member" && freeCount === 0) {
      setError("这个包当前已经是全部会员专享，无需修改。");
      return;
    }

    setBusy(true);
    setError("");
    setStatus("正在读取最新清单并备份…");
    try {
      const free = target === "free";
      const response = await fetch("/api/admin/packs/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ pack, free }),
      });
      if (response.status === 401 || response.status === 403) throw new Error("admin-session-expired");
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        free?: boolean;
        updated?: number;
        changedFields?: string[];
        backupPath?: string;
        backup?: unknown[];
        manifest?: unknown[];
      };
      if (!response.ok || !payload.ok) throw new Error(payload.error || "修改免费/会员设置失败，请稍后重试。");

      if (!Array.isArray(payload.backup) || !Array.isArray(payload.manifest) || !payload.backupPath) {
        throw new Error("接口没有返回可写回的采样清单，已中止修改，未做任何改动。");
      }

      const before = payload.backup as ImportedSample[];
      const nextManifest = payload.manifest as ImportedSample[];
      const patch = { free };

      // 写回顺序：先备份，再写主清单；都由当前管理员浏览器用 CloudBase 登录态完成
      setStatus("正在写入云端清单…");
      await writeManifest(before, payload.backupPath);
      await writeManifest(nextManifest);

      setStatus("正在回读核对字段…");
      const verified = await waitForManifest((latest) =>
        matchesPatch(before, latest as ImportedSample[], pack, patch)
      );
      if (!verified) {
        setStatus("");
        setError(
          `云端清单已写入，但回读核对未通过（可能 CDN 缓存尚未刷新）。` +
            `目标包 ${payload.updated ?? 0} 条记录的设置已提交修改，备份：${payload.backupPath}。请稍后刷新页面确认。`
        );
        setBusy(false);
        return;
      }

      setStatus(
        `已更新 ${payload.updated ?? 0} 条记录为「${payload.free ? "免费" : "会员专享"}」，字段核对通过（${
          payload.changedFields?.join("、") ?? "free"
        } 变化）。正在刷新页面…`
      );
      window.setTimeout(() => {
        window.location.assign(`/sounds?pack=${encodeURIComponent(pack)}`);
      }, 900);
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
        title={`仅管理员可用 · 当前：${allFree ? "免费" : freeCount === 0 ? "会员专享" : `混合（${freeCount}/${total} 免费）`}`}
        className="flex h-10 items-center gap-2 rounded-[6px] border border-line-strong px-4 text-[12px] font-semibold text-soft hover:border-accent hover:text-ink"
      >
        <Unlock className="size-4" />
        <AdminBadge />
        改会员/免费
        <span className="text-[10px] font-normal text-faint">当前：{stateShort}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/40 p-4" onClick={close}>
          <div
            className="w-full max-w-[520px] rounded-[10px] border border-line bg-card p-4 shadow-[0_24px_60px_rgba(9,9,14,0.28)]"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="切换免费或会员"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-ink">切换「{pack}」的免费/会员设置</h3>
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

            <div className="mt-3 rounded-[6px] bg-subtle-soft px-3 py-2 text-[11px] leading-relaxed text-muted">
              当前状态：
              <b className="font-semibold text-ink">
                {allFree ? "全部免费" : freeCount === 0 ? "全部会员专享" : `混合（${freeCount}/${total} 段免费）`}
              </b>
              ，共 {total} 段采样。
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="选择免费或会员专享">
              {(
                [
                  { value: "free", title: "免费", hint: `全部 ${total} 段免费下载` },
                  { value: "member", title: "会员专享", hint: "需要订阅或下载额度" },
                ] as const
              ).map((option) => {
                const active = target === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setTarget(option.value)}
                    disabled={busy}
                    aria-pressed={active}
                    className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-accent bg-accent-soft text-accent-ink"
                        : "border-line-strong bg-card text-soft hover:border-line-hover"
                    }`}
                  >
                    <span className="block text-[12px] font-bold">{option.title}</span>
                    <span className="mt-0.5 block text-[10px] leading-relaxed text-muted">{option.hint}</span>
                  </button>
                );
              })}
            </div>

            <p className="mt-2 rounded-[6px] bg-subtle-soft px-3 py-2 text-[11px] leading-relaxed text-muted">
              只改 free 字段，price、包名、音频、封面、介绍等其它字段不动。
              写回前会重新拉取线上最新清单并备份，写回后核对字段差异。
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
                {target === "free" ? "设为免费" : "设为会员专享"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

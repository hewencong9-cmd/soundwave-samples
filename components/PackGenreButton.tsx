"use client";

import { useState } from "react";
import { Loader2, Tag, X } from "lucide-react";
import { AdminBadge } from "@/components/AdminBadge";
import { GENRE_LABELS, toEnglishGenre } from "@/lib/genres";
import { waitForManifest, writeManifest } from "@/lib/client-manifest";
import { matchesPatch } from "@/lib/pack-field-diff";
import type { ImportedSample } from "@/lib/import-store";

interface PackGenreButtonProps {
  /** 当前包名 */
  pack: string;
  /** 当前包级风格（取包内第一条的风格） */
  currentGenre: string;
  /** 包内采样条数，用于提示影响范围 */
  count: number;
}

const CUSTOM = "__custom__";

function mergeOptions(extra: string[], current: string): string[] {
  const set = new Set<string>();
  for (const label of GENRE_LABELS) set.add(label);
  for (const item of extra) {
    const value = toEnglishGenre(item) || String(item ?? "").trim();
    if (value) set.add(value);
  }
  const normalizedCurrent = toEnglishGenre(current) || current.trim();
  if (normalizedCurrent) set.add(normalizedCurrent);
  return Array.from(set);
}

function describeError(caught: unknown): string {
  const raw = caught instanceof Error ? caught.message : String(caught ?? "");
  if (raw === "admin-session-expired") return "管理员登录已过期，请重新登录后再试。";
  if (/network|timeout|failed to fetch|load failed|abort|offline/i.test(raw)) {
    return "网络中断，风格没有保存成功，请检查网络后重试。";
  }
  return raw || "修改风格失败，请稍后重试。";
}

/** 管理员在包详情页把整包所有采样的风格统一改成新值 */
export function PackGenreButton({ pack, currentGenre, count }: PackGenreButtonProps) {
  const normalizedCurrent = toEnglishGenre(currentGenre) || currentGenre.trim();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<string[]>(() => mergeOptions([], normalizedCurrent));
  const [choice, setChoice] = useState(normalizedCurrent || CUSTOM);
  const [custom, setCustom] = useState(normalizedCurrent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const start = () => {
    if (busy) return;
    const initialOptions = mergeOptions([], normalizedCurrent);
    setOptions(initialOptions);
    setChoice(initialOptions.includes(normalizedCurrent) ? normalizedCurrent : CUSTOM);
    setCustom(normalizedCurrent);
    setError("");
    setStatus("");
    setOpen(true);

    // 拉取站点现有风格集合，和内置候选合并；失败时仍可使用内置候选手动输入
    fetch("/api/samples", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { samples?: Array<{ genre?: string }> } | null) => {
        if (!payload || !Array.isArray(payload.samples)) return;
        const merged = mergeOptions(
          payload.samples.map((sample) => String(sample?.genre ?? "")),
          normalizedCurrent
        );
        setOptions(merged);
        setChoice((prev) => (prev === CUSTOM ? CUSTOM : merged.includes(prev) ? prev : CUSTOM));
      })
      .catch(() => undefined);
  };

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError("");
    setStatus("");
  };

  const save = async () => {
    if (busy) return;
    const nextGenre = (choice === CUSTOM ? custom : choice).trim();
    if (!nextGenre) {
      setError("请选择或填写新风格。");
      return;
    }
    if (nextGenre === normalizedCurrent) {
      setError("新风格与当前风格相同，无需修改。");
      return;
    }

    setBusy(true);
    setError("");
    setStatus("正在读取最新清单并备份…");
    try {
      const response = await fetch("/api/admin/packs/genre", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ pack, genre: nextGenre }),
      });
      if (response.status === 401 || response.status === 403) throw new Error("admin-session-expired");
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        genre?: string;
        updated?: number;
        changedFields?: string[];
        backupPath?: string;
        backup?: unknown[];
        manifest?: unknown[];
      };
      if (!response.ok || !payload.ok) throw new Error(payload.error || "修改风格失败，请稍后重试。");

      if (!Array.isArray(payload.backup) || !Array.isArray(payload.manifest) || !payload.backupPath) {
        throw new Error("接口没有返回可写回的采样清单，已中止修改，未做任何改动。");
      }

      const before = payload.backup as ImportedSample[];
      const next = payload.manifest as ImportedSample[];
      const patch = { genre: nextGenre };

      // 写回顺序：先备份，再写主清单；都由当前管理员浏览器用 CloudBase 登录态完成
      setStatus("正在写入云端清单…");
      await writeManifest(before, payload.backupPath);
      await writeManifest(next);

      setStatus("正在回读核对字段…");
      const verified = await waitForManifest((latest) =>
        matchesPatch(before, latest as ImportedSample[], pack, patch)
      );
      if (!verified) {
        setStatus("");
        setError(
          `云端清单已写入，但回读核对未通过（可能 CDN 缓存尚未刷新）。` +
            `目标包 ${payload.updated ?? 0} 条记录的风格已提交修改，备份：${payload.backupPath}。请稍后刷新页面确认，或再次提交核对。`
        );
        setBusy(false);
        return;
      }

      setStatus(
        `已更新 ${payload.updated ?? 0} 条记录为「${payload.genre ?? nextGenre}」，字段核对通过（${
          payload.changedFields?.join("、") ?? "genre"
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
        title="仅管理员可用"
        className="flex h-10 items-center gap-2 rounded-[6px] border border-line-strong px-4 text-[12px] font-semibold text-soft hover:border-accent hover:text-ink"
      >
        <Tag className="size-4" />
        <AdminBadge />
        改风格
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/40 p-4" onClick={close}>
          <div
            className="w-full max-w-[520px] rounded-[10px] border border-line bg-card p-4 shadow-[0_24px_60px_rgba(9,9,14,0.28)]"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="修改采样包风格"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold text-ink">修改「{pack}」的风格</h3>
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
              新风格
              <select
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
                disabled={busy}
                className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-2 text-[12px] font-normal outline-none focus:border-accent disabled:bg-subtle"
              >
                {options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
                <option value={CUSTOM}>自定义风格…</option>
              </select>
            </label>

            {choice === CUSTOM && (
              <label className="mt-2 block text-[11px] font-semibold text-mid">
                自定义风格
                <input
                  value={custom}
                  onChange={(event) => setCustom(event.target.value)}
                  disabled={busy}
                  autoFocus
                  maxLength={40}
                  placeholder="例如 Boom Bap、氛围、Cinematic"
                  className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[12px] font-normal outline-none focus:border-accent disabled:bg-subtle"
                />
              </label>
            )}

            <p className="mt-2 rounded-[6px] bg-subtle-soft px-3 py-2 text-[11px] leading-relaxed text-muted">
              会把该包内全部 {count} 条采样的风格统一改为新值（当前：
              {normalizedCurrent || "未设置"}）。只改 genre 字段，包名、音频、封面、介绍等其它字段不动。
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
                保存新风格
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

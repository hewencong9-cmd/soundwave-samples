"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";
import { getCloudbaseApp } from "@/lib/cloudbase/client";
import { writeManifest } from "@/lib/client-manifest";
import { useCollectionStore } from "@/stores/collectionStore";
import { usePlayerStore } from "@/stores/playerStore";
import { AdminBadge } from "@/components/AdminBadge";

interface PackDeleteButtonProps {
  pack: string;
}

interface DeletionPlan {
  samples: number;
  files: number;
}

interface DeleteSummary {
  samples: number;
  files: number;
}

interface DeleteFileResult {
  code?: string;
  message?: string;
  fileList?: Array<{ code?: string; message?: string; fileID: string }>;
}

const SUCCESS_CODE = /^(success|ok|0)$/i;

/** CloudBase SDK 网关模式会 reject 普通对象，必须提取 message/code，避免显示 [object Object] */
function rawErrorText(caught: unknown): string {
  if (caught instanceof Error) return caught.message;
  if (typeof caught === "string") return caught;
  if (caught && typeof caught === "object") {
    const record = caught as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "";
    const code =
      typeof record.code === "string" || typeof record.code === "number" ? String(record.code) : "";
    if (message && code) return `${message}（${code}）`;
    if (message) return message;
    if (code) return code;
    try {
      const json = JSON.stringify(caught);
      return json && json !== "{}" ? json : "";
    } catch {
      return "";
    }
  }
  return "";
}

function errorText(caught: unknown): string {
  const raw = rawErrorText(caught);
  if (raw === "admin-expired") return "管理员登录已过期，请重新登录后再试。";
  if (/permission|denied|forbidden|unauthori[sz]ed|403|401|acl|security|rule/i.test(raw)) {
    return "没有删除权限：请确认当前账号是管理员，且云存储规则允许管理员删除文件。";
  }
  if (/network|timeout|failed to fetch|load failed|abort|offline/i.test(raw)) {
    return "网络中断，删除没有完成，请检查网络后重试。";
  }
  return raw || "删除失败，请稍后再试。";
}

/** CloudBase deleteFile 单次最多 50 个 fileID，超过会被整批拒绝 */
const DELETE_BATCH_SIZE = 50;

/** 删除云端对象；按 50 个一批顺序执行，返回精确失败的 fileID，便于只重试没删掉的部分 */
async function deleteCloudFiles(fileIDs: string[]): Promise<{ failed: string[]; message?: string }> {
  if (fileIDs.length === 0) return { failed: [] };

  const app = getCloudbaseApp() as unknown as {
    deleteFile?: (params: { fileList: string[] }) => Promise<DeleteFileResult>;
  };
  if (!app.deleteFile) return { failed: fileIDs, message: "当前云环境不支持删除文件" };

  const failed: string[] = [];
  let message: string | undefined;

  for (let start = 0; start < fileIDs.length; start += DELETE_BATCH_SIZE) {
    const batch = fileIDs.slice(start, start + DELETE_BATCH_SIZE);
    try {
      const result = await app.deleteFile({ fileList: batch });
      const entries = Array.isArray(result?.fileList) ? result.fileList : [];
      if (entries.length > 0) {
        for (const entry of entries) {
          if (entry.code && !SUCCESS_CODE.test(entry.code)) {
            failed.push(entry.fileID);
            if (!message) message = entry.message || entry.code;
          }
        }
        continue;
      }
      if (result?.code && !SUCCESS_CODE.test(result.code)) {
        failed.push(...batch);
        if (!message) message = result.message || result.code;
      }
    } catch (caught) {
      failed.push(...batch);
      if (!message) message = rawErrorText(caught) || undefined;
    }
  }

  return { failed, message };
}

export function PackDeleteButton({ pack }: PackDeleteButtonProps) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<DeletionPlan | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<DeleteSummary | null>(null);
  const [pendingFiles, setPendingFiles] = useState<string[]>([]);

  function finish(result: DeleteSummary, remainingFiles = 0) {
    const params = new URLSearchParams({
      deletedPack: pack,
      deletedSamples: String(result.samples),
      deletedFiles: String(Math.max(0, result.files - remainingFiles)),
    });
    if (remainingFiles > 0) params.set("remainingFiles", String(remainingFiles));
    window.location.assign(`/sounds?${params.toString()}`);
  }

  const close = () => {
    if (busy) return;
    // 记录已经删除、只剩文件清理失败时，关闭弹窗直接回采样库并提示剩余文件
    if (pendingFiles.length > 0 && summary) {
      finish(summary, pendingFiles.length);
      return;
    }
    setOpen(false);
    setPlan(null);
    setTyped("");
    setError("");
    setSummary(null);
    setPendingFiles([]);
  };

  const start = async () => {
    if (busy) return;
    setOpen(true);
    setPlan(null);
    setTyped("");
    setError("");
    setSummary(null);
    setPendingFiles([]);
    setLoadingPlan(true);
    try {
      const response = await fetch(`/api/admin/packs/delete?pack=${encodeURIComponent(pack)}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        samples?: number;
        files?: number;
      };
      if (response.status === 401 || response.status === 403) throw new Error("admin-expired");
      if (!response.ok || !payload.ok) throw new Error(payload.error || "无法统计删除范围");
      setPlan({ samples: Number(payload.samples) || 0, files: Number(payload.files) || 0 });
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setLoadingPlan(false);
    }
  };

  const confirmDelete = async () => {
    if (busy || loadingPlan || !plan) return;
    if (typed.trim() !== pack) {
      setError("请输入完整的包名以确认删除。");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/packs/delete", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pack, confirm: typed.trim() }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        manifest?: unknown;
        removedSamples?: number;
        removedFiles?: number;
        sampleIds?: unknown;
        fileIDs?: unknown;
      };
      if (response.status === 401 || response.status === 403) throw new Error("admin-expired");
      if (!response.ok || !payload.ok) throw new Error(payload.error || "删除失败");

      const manifest = Array.isArray(payload.manifest) ? payload.manifest : null;
      if (!manifest) throw new Error("删除接口没有返回采样清单，已中止写入，未删除任何云端文件。");

      const sampleIds = Array.isArray(payload.sampleIds)
        ? payload.sampleIds.filter((id): id is string => typeof id === "string")
        : [];
      const fileIDs = Array.isArray(payload.fileIDs)
        ? payload.fileIDs.filter((id): id is string => typeof id === "string")
        : [];
      const result: DeleteSummary = {
        samples: Number(payload.removedSamples) || 0,
        files: Number(payload.removedFiles) || fileIDs.length,
      };

      // 顺序一：先把新清单写回云存储。写失败则线上数据完全没变，直接中止。
      try {
        await writeManifest(manifest);
      } catch (caught) {
        throw new Error(`云端清单写入失败，已中止删除，未删除任何云端文件。${errorText(caught)}`);
      }

      // 顺序二：清掉本机收藏与正在播放的已删除采样
      useCollectionStore.getState().removePackReferences(pack, sampleIds);
      const playing = usePlayerStore.getState().currentSound;
      if (playing && sampleIds.includes(playing.id)) {
        usePlayerStore.getState().setIsPlaying(false);
        usePlayerStore.getState().setCurrentSound(null);
      }

      // 顺序三：最后删云端文件；失败只留下孤儿文件，不破坏清单
      setSummary(result);
      const files = await deleteCloudFiles(fileIDs);
      if (files.failed.length > 0) {
        setPendingFiles(files.failed);
        setError(
          `清单已更新，但有 ${files.failed.length} 个云端文件没删掉${files.message ? `（${files.message}）` : ""}。` +
            "这些文件已不再被站点引用，可以重试清理。",
        );
        setBusy(false);
        return;
      }

      finish(result);
    } catch (caught) {
      setError(errorText(caught));
      setBusy(false);
    }
  };

  const retryFiles = async () => {
    if (busy || pendingFiles.length === 0) return;
    setBusy(true);
    setError("");
    const files = await deleteCloudFiles(pendingFiles);
    if (files.failed.length > 0) {
      setPendingFiles(files.failed);
      setError(
        `仍有 ${files.failed.length} 个云端文件未删除${files.message ? `（${files.message}）` : ""}，可以稍后重试。`,
      );
      setBusy(false);
      return;
    }
    setPendingFiles([]);
    if (summary) finish(summary);
    else setBusy(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void start()}
        title="仅管理员可用"
        className="flex h-10 items-center gap-2 rounded-[6px] border border-danger-line px-4 text-[12px] font-semibold text-danger-strong hover:border-danger hover:bg-danger-soft"
      >
        <Trash2 className="size-4" />
        <AdminBadge />
        删除采样包
      </button>

      {open && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/40 p-4" onClick={close}>
          <div
            className="w-full max-w-[480px] rounded-[10px] border border-line bg-card p-4 shadow-[0_24px_60px_rgba(9,9,14,0.28)]"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="删除采样包"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-danger-soft text-danger">
                  <AlertTriangle className="size-4" />
                </span>
                <div>
                  <h3 className="text-[14px] font-bold text-ink">删除采样包「{pack}」</h3>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">此操作不可撤销，请确认删除范围。</p>
                </div>
              </div>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                aria-label="关闭"
                className="flex size-7 shrink-0 items-center justify-center rounded-[5px] text-faint hover:bg-subtle hover:text-ink disabled:opacity-40"
              >
                <X className="size-4" />
              </button>
            </div>

            <dl className="mt-3 space-y-2 rounded-[8px] border border-danger-line bg-danger-soft px-3 py-2.5 text-[12px]">
              <div className="flex items-center justify-between">
                <dt className="text-muted">将删除采样</dt>
                <dd className="font-semibold text-ink">
                  {loadingPlan ? "统计中…" : plan ? `${plan.samples} 条` : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-muted">云存储文件（音频 + 封面）</dt>
                <dd className="font-semibold text-ink">
                  {loadingPlan ? "统计中…" : plan ? `${plan.files} 个` : "—"}
                </dd>
              </div>
            </dl>

            <p className="mt-2 text-[11px] leading-relaxed text-faint">
              会从云端清单移除该包的全部采样记录，并删除这些记录独占的音频与封面对象；仍被其他包引用的文件会保留。
              其他用户收藏夹里的失效引用会在他们下次打开采样库时自动清理。
            </p>

            <label className="mt-3 block text-[11px] font-semibold text-mid">
              输入包名「{pack}」以确认
              <input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                disabled={busy || loadingPlan || Boolean(summary)}
                autoFocus
                spellCheck={false}
                placeholder={pack}
                className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[12px] font-normal outline-none focus:border-danger disabled:bg-subtle"
              />
            </label>

            {error && (
              <p className="mt-2 rounded-[6px] bg-danger-soft px-3 py-2 text-[12px] font-medium leading-relaxed text-danger-strong">
                {error}
              </p>
            )}

            {pendingFiles.length > 0 ? (
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (summary) finish(summary, pendingFiles.length);
                  }}
                  disabled={busy}
                  className="h-9 flex-1 rounded-[6px] border border-line-strong text-[12px] font-semibold text-soft hover:border-line-hover disabled:opacity-50"
                >
                  返回采样库
                </button>
                <button
                  type="button"
                  onClick={() => void retryFiles()}
                  disabled={busy}
                  className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-danger text-[12px] font-bold text-white hover:bg-danger-strong disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy && <Loader2 className="size-3.5 animate-spin" />}
                  重试删除文件（{pendingFiles.length}）
                </button>
              </div>
            ) : (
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
                  onClick={() => void confirmDelete()}
                  disabled={busy || loadingPlan || !plan || typed.trim() !== pack}
                  className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-danger text-[12px] font-bold text-white hover:bg-danger-strong disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy && <Loader2 className="size-3.5 animate-spin" />}
                  永久删除
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

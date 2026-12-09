"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Download, Lock, PackagePlus, ShoppingBag, X } from "lucide-react";
import { CoverImage } from "@/components/CoverImage";
import { useDownloadGate } from "@/stores/downloadStore";
import { useMembershipStore } from "@/stores/membershipStore";
import { useQuotaStore } from "@/stores/quotaStore";
import { downloadSample } from "@/lib/download";
import { openDownloadUrl } from "@/lib/download-client";
import { AFDIAN_READY } from "@/lib/afdian";
import { formatCNY, plans } from "@/lib/plans";

export function DownloadGate() {
  const sample = useDownloadGate((state) => state.sample);
  const close = useDownloadGate((state) => state.close);
  const isMember = useMembershipStore((state) => state.member);
  const quota = useQuotaStore((state) => state.snapshot);
  const quotaReady = useQuotaStore((state) => state.ready);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sample) return;
    setBusy(false);
    setError(null);
    void useQuotaStore.getState().refresh();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [sample, close]);

  if (!sample) return null;

  const isFree = Boolean(sample.free || sample.uploaded);
  const owned = Boolean(quota?.downloaded.includes(sample.id));
  const remaining = quota?.balance ?? 0;
  const exhausted = isMember && quotaReady && !isFree && !owned && remaining <= 0;
  const loadingQuota = isMember && !quotaReady && !isFree && !owned;
  const canDownload = isFree || owned || (isMember && quotaReady && remaining > 0);
  const resetLabel = quota?.nextResetLabel ?? "下月 1 日";

  const downloadNow = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await downloadSample(sample);
    useQuotaStore.getState().apply(result.snapshot);
    if (result.ok && result.url) {
      openDownloadUrl(result.url);
      close();
      return;
    }
    setBusy(false);
    setError(result.message ?? "下载失败，请稍后再试");
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="会员采样说明"
    >
      <div className="w-full max-w-[430px] rounded-[14px] bg-card p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                canDownload ? "bg-accent-soft text-accent-ink" : "bg-warn-soft text-warn"
              }`}
            >
              {canDownload ? <Check className="size-3" /> : <Lock className="size-3" />}
              {owned ? "已永久拥有" : isFree ? "免费采样" : exhausted ? "本月额度已用完" : isMember ? "会员已解锁" : "订阅会员"}
            </span>
            <h2 className="mt-2 text-[22px] font-bold leading-tight">
              {owned ? "重新下载这段采样" : isFree ? "下载这段采样" : exhausted ? "本月下载额度已用完" : "下载这段采样"}
            </h2>
          </div>
          <button onClick={close} aria-label="关闭" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-subtle-soft">
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 flex items-center gap-3 rounded-[10px] bg-subtle-soft p-2.5">
          <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-[6px]">
            <CoverImage src={sample.imageUrl ?? "/assets/cover-lofi.jpg"} alt={sample.title} sizes="56px" className="object-cover" iconClassName="size-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{sample.title}</p>
            <p className="mt-0.5 truncate text-[12px] text-muted">
              {sample.pack} · {sample.type} · 每分钟 {sample.bpm} 拍</p>
          </div>
        </div>

        {canDownload ? (
          <>
            <p className="mt-4 text-[13px] leading-relaxed text-muted">
              {owned
                ? "这条采样已经下载过，永久可用，重新下载不会扣减额度。"
                : isFree
                  ? "免费采样可直接下载，不消耗会员额度。"
                  : quotaReady
                    ? `本月剩余 ${remaining} 次，下载这条采样将扣除 1 次。`
                    : "正在读取本月额度…"}
            </p>
            {error && <p className="mt-2 text-[12px] leading-relaxed text-danger">{error}</p>}
            <button onClick={downloadNow} disabled={busy || (!quotaReady && !isFree && !owned)} className="btn btn-coral mt-4 w-full disabled:opacity-60">
              {busy ? "准备下载…" : owned ? "重新下载" : "下载采样"}
              <Download className="size-4" />
            </button>
          </>
        ) : exhausted ? (
          <>
            <p className="mt-4 text-[13px] leading-relaxed text-muted">
              本月额度已用完，{resetLabel}恢复 {quota?.monthlyGrant ?? 45} 次。已下载的采样仍然可以随时重新下载，不扣次数。
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <span className="flex cursor-not-allowed items-center justify-center gap-1 rounded-[6px] border border-dashed border-line-strong px-2 py-2 text-[12px] text-faint">
                <PackagePlus className="size-3.5" />
                加量包 · 即将上线
              </span>
              <span className="flex cursor-not-allowed items-center justify-center gap-1 rounded-[6px] border border-dashed border-line-strong px-2 py-2 text-[12px] text-faint">
                <ShoppingBag className="size-3.5" />
                单包买断 · 即将上线
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-faint">
              额度不够？加量包与单包买断正在准备中，等爱发电商品上架后开放。</p>
          </>
        ) : loadingQuota ? (
          <>
            <p className="mt-4 text-[13px] leading-relaxed text-muted">正在读取本月下载额度…</p>
            <button disabled className="btn btn-coral mt-4 w-full opacity-60">
              准备下载…
            </button>
          </>
        ) : (
          <>
            <p className="mt-4 text-[13px] leading-relaxed text-muted">
              本站只提供试听和免费采样。订阅会员后每月 45 次下载，已下载的采样永久可用。</p>

            {AFDIAN_READY ? (
              <div className="mt-4 space-y-2">
                <p className="text-[12px] font-semibold tracking-[0.12em] text-faint">订阅会员</p>
                {plans.map((plan) => (
                  <a
                    key={plan.id}
                    href={`/api/afdian/checkout?plan=${plan.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className={`flex h-11 items-center justify-between rounded-[6px] border px-3 text-[14px] font-semibold transition-colors ${
                      plan.highlighted
                        ? "border-accent bg-accent text-white hover:bg-accent-strong"
                        : "border-line-strong bg-card text-ink hover:border-accent/60 hover:bg-accent-softer"
                    }`}
                  >
                    <span className="flex items-center gap-1.5">{plan.name}</span>
                    <span className="flex items-center gap-1">
                      {formatCNY(plan.price)} / 月                      <ArrowUpRight className="size-3.5" />
                    </span>
                  </a>
                ))}
              </div>
            ) : (
              <span className="btn mt-4 w-full cursor-not-allowed bg-accent-soft text-accent-ink opacity-70">
                订阅页配置中
              </span>
            )}

            <p className="mt-3 text-[11px] leading-relaxed text-faint">
              付款成功后回到本站会自动解锁；如果几分钟后仍未解锁，请刷新页面或重新登录账号。</p>
          </>
        )}

        <Link href="/pricing" onClick={close} className="btn btn-line mt-2 w-full">
          查看订阅方案与额度说明
        </Link>

        <p className="mt-3 text-center text-[11px] text-faint">付款、发票与退款由爱发电提供。</p>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { CalendarClock, Gauge, PackagePlus, ShoppingBag } from "lucide-react";
import { useQuotaStore } from "@/stores/quotaStore";

function formatReset(iso: string | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
}

export function QuotaCard({ className = "" }: { className?: string }) {
  const ready = useQuotaStore((state) => state.ready);
  const snapshot = useQuotaStore((state) => state.snapshot);
  const error = useQuotaStore((state) => state.error);

  if (!ready) {
    return (
      <div className={`rounded-[14px] border border-line bg-card p-4 text-[12px] text-faint ${className}`}>
        额度读取中…
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className={`rounded-[14px] border border-line bg-card p-4 text-[12px] text-faint ${className}`}>
        {error ?? "额度暂不可用"}
      </div>
    );
  }

  const exhausted = snapshot.member && snapshot.balance <= 0;
  const percent = snapshot.cap > 0 ? Math.min(100, Math.round((snapshot.balance / snapshot.cap) * 100)) : 0;

  return (
    <div className={`rounded-[14px] border border-line bg-card p-4 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-accent-ink">
          <Gauge className="size-3.5" />
          本月下载额度
        </div>
        <span
          className={`rounded-full px-2 py-1 text-[11px] font-semibold ${
            snapshot.member ? "bg-accent-soft text-accent-ink" : "bg-subtle text-muted"
          }`}
        >
          {snapshot.member ? "会员生效中" : "未开通会员"}
        </span>
      </div>

      <div className="mt-3 flex items-baseline gap-1">
        <span className="text-[34px] font-bold leading-none tracking-[-0.04em]">{snapshot.balance}</span>
        <span className="text-[13px] text-muted">/ {snapshot.cap} 次可用</span>
      </div>

      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle">
        <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
      </div>

      <dl className="mt-3 space-y-1.5 border-t border-line-soft pt-3 text-[12px]">
        <div className="flex justify-between">
          <dt className="text-muted">本月已用</dt>
          <dd>{snapshot.usedThisMonth} 条</dd>
        </div>
        <div className="flex justify-between">
          <dt className="flex items-center gap-1 text-muted">
            <CalendarClock className="size-3" />
            下次重置
          </dt>
          <dd>{formatReset(snapshot.nextResetAt)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">每月发放</dt>
          <dd>{snapshot.monthlyGrant} 次，未用完可滚存</dd>
        </div>
      </dl>

      {exhausted && (
        <p className="mt-3 rounded-[8px] bg-warn-soft px-2.5 py-2 text-[11.5px] leading-relaxed text-warn">
          本月额度已用完，{snapshot.nextResetLabel}恢复 {snapshot.monthlyGrant} 次。
        </p>
      )}

      {!snapshot.member && (
        <Link href="/pricing" className="btn btn-coral mt-3 !h-8 w-full !text-[12px]">
          开通会员，每月 {snapshot.monthlyGrant} 次下载
        </Link>
      )}

      <div className="mt-3 border-t border-line-soft pt-3">
        <div className="flex gap-2">
          <span className="flex flex-1 cursor-not-allowed items-center justify-center gap-1 rounded-[6px] border border-dashed border-line-strong px-2 py-1.5 text-[11px] text-faint">
            <PackagePlus className="size-3.5" />
            加量包
          </span>
          <span className="flex flex-1 cursor-not-allowed items-center justify-center gap-1 rounded-[6px] border border-dashed border-line-strong px-2 py-1.5 text-[11px] text-faint">
            <ShoppingBag className="size-3.5" />
            单包买断
          </span>
        </div>
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-faint">
          额度不够？加量包与单包买断正在准备中，等爱发电商品上架后开放。
        </p>
      </div>
    </div>
  );
}

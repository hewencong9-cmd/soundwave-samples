"use client";

import { useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Check, Download, Lock, X } from "lucide-react";
import { useDownloadGate } from "@/stores/downloadStore";
import { useMembershipStore } from "@/stores/membershipStore";
import { AFDIAN_READY } from "@/lib/afdian";
import { formatCNY, plans } from "@/lib/plans";

export function DownloadGate() {
  const sample = useDownloadGate((state) => state.sample);
  const close = useDownloadGate((state) => state.close);
  const isMember = useMembershipStore((state) => state.member);

  useEffect(() => {
    if (!sample) return;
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

  const downloadNow = () => {
    window.location.href = `/api/download/${sample.id}`;
    close();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="会员采样说明"
    >
      <div className="w-full max-w-[430px] rounded-[14px] bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                isMember ? "bg-[#eef3ff] text-[#1d4ed8]" : "bg-[#eef3ff] text-[#1d4ed8]"
              }`}
            >
              {isMember ? <Check className="size-3" /> : <Lock className="size-3" />}
              {isMember ? "会员已解锁" : "订阅会员"}
            </span>
            <h2 className="mt-2 text-[22px] font-bold leading-tight">
              {isMember ? "下载这段采样" : "订阅会员后下载这段采样"}
            </h2>
          </div>
          <button onClick={close} aria-label="关闭" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#74747d] hover:bg-[#f5f5f7]">
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 flex items-center gap-3 rounded-[10px] bg-[#f7f7f9] p-2.5">
          <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-[6px]">
            <Image src={sample.imageUrl ?? "/assets/cover-lofi.jpg"} alt={sample.title} fill sizes="56px" className="object-cover" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{sample.title}</p>
            <p className="mt-0.5 truncate text-[12px] text-[#74747d]">
              {sample.pack} · {sample.type} · 每分钟 {sample.bpm} 拍</p>
          </div>
        </div>

        {isMember ? (
          <>
            <p className="mt-4 text-[13px] leading-relaxed text-[#74747d]">
              会员权益已生效，可以直接下载全部会员采样。</p>
            <button onClick={downloadNow} className="btn btn-coral mt-4 w-full">
              下载采样
              <Download className="size-4" />
            </button>
          </>
        ) : (
          <>
            <p className="mt-4 text-[13px] leading-relaxed text-[#74747d]">
              本站只提供试听和免费采样。订阅会员并在爱发电付款后，回到本站即可自动解锁全部会员采样。</p>

            {AFDIAN_READY ? (
              <div className="mt-4 space-y-2">
                <p className="text-[12px] font-semibold tracking-[0.12em] text-[#9a9aa3]">订阅会员</p>
                {plans.map((plan) => (
                  <a
                    key={plan.id}
                    href={`/api/afdian/checkout?plan=${plan.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className={`flex h-11 items-center justify-between rounded-[6px] border px-3 text-[14px] font-semibold transition-colors ${
                      plan.highlighted
                        ? "border-[#2563eb] bg-[#2563eb] text-white hover:bg-[#1d4ed8]"
                        : "border-[#e0e0e5] bg-white text-[#161618] hover:border-[#2563eb]/60 hover:bg-[#f7f9ff]"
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
              <span className="btn mt-4 w-full cursor-not-allowed bg-[#eef3ff] text-[#1d4ed8] opacity-70">
                订阅页配置中
              </span>
            )}

            <p className="mt-3 text-[11px] leading-relaxed text-[#9a9aa3]">
              付款成功后回到本站会自动解锁；如果几分钟后仍未解锁，请刷新页面或重新登录账号。</p>
          </>
        )}

        <Link href="/pricing" onClick={close} className="btn btn-line mt-2 w-full">
          查看订阅方案
        </Link>

        <p className="mt-3 text-center text-[11px] text-[#9a9aa3]">付款、发票与退款由爱发电提供。</p>
      </div>
    </div>
  );
}

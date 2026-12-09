"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Check, Minus, Plus } from "lucide-react";
import { formatCNY, plans, type PlanId } from "@/lib/plans";
import { samples } from "@/lib/data";
import { AFDIAN_READY } from "@/lib/afdian";
import { SiteFooter } from "@/components/SiteFooter";
import { QuotaCard } from "@/components/QuotaCard";
import { useMembershipStore } from "@/stores/membershipStore";

function SubscribeButton({
  planId = "member",
  className,
  children,
}: {
  planId?: PlanId;
  className: string;
  children: React.ReactNode;
}) {
  if (!AFDIAN_READY) {
    return <span className={`${className} cursor-not-allowed opacity-60`}>订阅页配置中</span>;
  }
  return (
    <a href={`/api/afdian/checkout?plan=${planId}`} target="_blank" rel="noreferrer" className={className}>
      {children}
      <ArrowUpRight className="size-3.5" />
    </a>
  );
}

const steps = [
  { title: "订阅会员", note: "按月订阅，在爱发电完成开通。" },
  { title: "在爱发电付款", note: "支持微信、支付宝，付款与发票由爱发电提供。" },
  { title: "下载会员采样", note: "回到本站下载，每月 45 次额度，已下载永久可用。" },
];

const faqs = [
  {
    question: "为什么要在爱发电付款？",
    answer:
      "本站是个人开发者维护的采样目录，不直接处理支付。会员和数字商品都在爱发电上架，付款、订单和下载由爱发电完成。",
  },
  {
    question: "免费采样和会员采样有什么区别？",
    answer:
      "免费采样无需登录，直接在本站下载。会员采样需要爱发电会员，点击会员采样会跳转到爱发电解锁。",
  },
  {
    question: "每月 45 次下载怎么计算？",
    answer:
      "1 次额度可下载 1 条采样；整包按包内新增条数 × 0.7 四舍五入扣减（例如 46 条扣 32 次）。同一条采样重复下载不重复扣减，试听和查看波形不消耗额度。",
  },
  {
    question: "额度用完了怎么办？",
    answer:
      "每月 1 日重置，未用完的额度可滚存至下月，累计上限 90 次。用完后可以等下次重置，或留意即将上线的加量包与单包买断。已下载的采样永久可用，随时可以重新下载。",
  },
  {
    question: "可以随时取消会员吗？",
    answer: "可以。会员的续费与取消在爱发电管理；已经下载的采样永久保留。",
  },
  {
    question: "采样可以商用吗？",
    answer:
      "可以。会员方案包含免版税商用授权，可用于流媒体发行、广告、游戏与影视配乐。禁止将采样原样转售或重新打包发布。",
  },
  {
    question: "购买后怎么下载？",
    answer:
      "爱发电付款成功后，按爱发电页面上的提示查看下载内容。遇到问题可以联系爱发电页面上的客服方式。",
  },
];

export function PricingPage() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const isMember = useMembershipStore((state) => state.member);
  const expiresAt = useMembershipStore((state) => state.expiresAt);
  const expiresText = expiresAt ? new Date(expiresAt).toLocaleDateString("zh-CN") : null;

  return (
    <div>
      <div className="mx-auto max-w-[1500px] px-4 pb-16 pt-5 md:px-6 lg:px-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[12px] font-semibold tracking-[0.16em] text-accent-ink">订阅</p>
            <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.04em] md:text-[36px]">订阅会员，解锁全部采样</h1>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-muted">
              免费采样直接下载；订阅会员后全库试听、每月 45 次下载，已下载的采样永久可用。本站不收款，付款、发票与会员管理都在爱发电完成。</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {["每月 45 次下载", "已下载永久可用", "微信 / 支付宝", "随时取消"].map((tag) => (
              <span key={tag} className="rounded-full bg-card px-2.5 py-1 text-[12px] text-soft ring-1 ring-line">
                {tag}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-card px-4 py-3 text-[13px] text-soft">
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-ink">按月订阅</span>
          <span>会员在爱发电按月自动续费，随时可以取消；本站不直接收款。</span>
          {isMember && (
            <span className="ml-auto rounded-full bg-accent-strong px-2.5 py-1 text-[11px] font-semibold text-white">
              会员已解锁{expiresText ? ` · 至 ${expiresText}` : ""}
            </span>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-accent-soft px-4 py-3 text-[13px] text-soft">
          <span className="rounded-full bg-card px-2.5 py-1 text-[11px] font-semibold text-accent-ink">免费采样</span>
          <span>现有 {samples.filter((sample) => sample.free).length} 段采样无需开通会员，直接下载。</span>
        </div>

        <div className="mx-auto mt-4 max-w-[520px]">
          {plans.map((plan) => {
            return (
              <div
                key={plan.id}
                className={`flex flex-col rounded-[10px] border p-5 shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-all hover:-translate-y-0.5 ${
                  plan.highlighted ? "border-accent bg-accent-softer shadow-[0_16px_40px_rgba(37,99,235,0.10)]" : "border-line bg-card"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[20px] font-semibold">{plan.name}</h2>
                    <p className="mt-1 text-[13px] text-muted">{plan.tagline}</p>
                  </div>
                </div>

                <div className="mt-5 flex items-baseline gap-1">
                  <span className="text-[38px] font-bold leading-none tracking-[-0.04em]">{formatCNY(plan.price)}</span>
                  <span className="text-[13px] text-muted">/ 月</span>
                </div>
                <p className="mt-1.5 text-[12px] text-muted">按月支付，随时取消。</p>

                <ul className="mt-5 flex-1 space-y-2.5 border-t border-line pt-4">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-[14px] text-soft">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-accent-ink" />
                      {feature}
                    </li>
                  ))}
                </ul>

                <SubscribeButton planId={plan.id} className={`btn mt-5 w-full ${plan.highlighted ? "btn-coral" : "btn-line"}`}>
                  去爱发电订阅
                </SubscribeButton>
              </div>
            );
          })}
        </div>

        <div className="mx-auto mt-4 max-w-[520px]">
          <QuotaCard />
        </div>

        <p className="mt-3 text-[10.5px] text-muted">价格以爱发电页面为准；本站仅做展示，不直接收款。</p>

        <div className="mt-8 grid gap-4 rounded-[10px] border border-line bg-card p-5 md:grid-cols-3">
          {steps.map((step, index) => (
            <div key={step.title} className="border-t border-line pt-3 first:border-t-0 first:pt-0 md:border-l md:border-t-0 md:pl-5 md:pt-0 md:first:border-l-0 md:first:pl-0">
              <span className="text-[12px] text-faint">{String(index + 1).padStart(2, "0")}</span>
              <h3 className="mt-1 text-[15px] font-semibold">{step.title}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">{step.note}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-[280px_1fr]">
          <div>
            <p className="text-[12px] font-semibold tracking-[0.16em] text-accent-ink">常见问题</p>
            <h2 className="mt-1.5 text-[24px] font-bold">你可能想知道</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">会员问题请联系爱发电页面上的客服入口。</p>
          </div>
          <div>
            {faqs.map((faq, index) => {
              const open = openFaq === index;
              return (
                <div key={faq.question} className="border-t border-line last:border-b">
                  <button
                    onClick={() => setOpenFaq(open ? null : index)}
                    className="flex w-full items-center justify-between gap-4 py-4 text-left"
                    aria-expanded={open}
                  >
                    <span className="text-[15px] font-semibold">{faq.question}</span>
                    {open ? <Minus className="size-4 shrink-0 text-accent-ink" /> : <Plus className="size-4 shrink-0 text-muted" />}
                  </button>
                  <div className={`grid transition-all duration-300 ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                    <div className="overflow-hidden">
                      <p className="max-w-2xl pb-4 text-[14px] leading-relaxed text-muted">{faq.answer}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center rounded-[10px] border border-line bg-card px-6 py-10 text-center">
          <p className="text-[12px] font-semibold tracking-[0.16em] text-accent-ink">随时开始</p>
          <h2 className="mt-2 text-[24px] font-bold">先试听，再决定。</h2>
          <p className="mt-2 text-[14px] text-muted">免费采样直接下载，订阅会员在爱发电完成。</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/sounds" className="btn btn-line">
              浏览免费采样
              <ArrowRight className="size-4" />
            </Link>
            <SubscribeButton className="btn btn-coral">
              去爱发电订阅
            </SubscribeButton>
          </div>
        </div>
      </div>

      <SiteFooter />
    </div>
  );
}

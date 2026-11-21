"use client";

import Link from "next/link";
import { AFDIAN_MEMBER_URL, AFDIAN_READY } from "@/lib/afdian";

const columns = [
  {
    title: "产品",
    links: [
      { label: "采样库", href: "/sounds" },
      { label: "采样包", href: "/packs" },
      { label: "订阅", href: "/pricing" },
    ],
  },
  {
    title: "会员",
    links: [
      { label: "去爱发电订阅", href: AFDIAN_MEMBER_URL, external: true },
      { label: "常见问题", href: "/pricing" },
      { label: "授权说明", href: "/pricing" },
    ],
  },
  {
    title: "关于",
    links: [
      { label: "采样社区", href: "/sounds" },
      { label: "制作人计划", href: "/packs" },
      { label: "联系我们", href: AFDIAN_MEMBER_URL, external: true },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-[#e6e6ea] bg-white">
      <div className="mx-auto max-w-[1280px] px-5 py-10 md:px-8">
        <div className="grid gap-8 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div>
            <Link href="/sounds" className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center gap-[2px] rounded-[10px] bg-[#2563eb]">
                <i className="h-2 w-[2px] rounded-full bg-white" />
                <i className="h-4 w-[2px] rounded-full bg-white" />
                <i className="h-3 w-[2px] rounded-full bg-white" />
                <i className="h-5 w-[2px] rounded-full bg-white" />
              </span>
              <span className="text-[16px] font-bold tracking-[-0.04em]">soundwave</span>
            </Link>
            <p className="mt-3 max-w-xs text-[14px] leading-relaxed text-[#74747d]">
              一个为专业制作人准备的采样目录。试听、收藏、下载，也遇见正在做歌的人。
            </p>
            <p className="mt-2 max-w-xs text-[12px] leading-relaxed text-[#9a9aa3]">
              会员付款与下载由爱发电提供。
            </p>
          </div>

          {columns.map((column) => (
            <div key={column.title}>
              <p className="text-[13px] font-semibold tracking-wider text-[#74747d]">{column.title}</p>
              <ul className="mt-3 space-y-2">
                {column.links.map((link) => (
                  <li key={`${column.title}-${link.label}`}>
                    {link.external ? (
                      AFDIAN_READY ? (
                        <a
                          href={link.href}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[14px] text-[#3f3f46] transition-colors hover:text-[#1d4ed8]"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <span className="text-[14px] text-[#9a9aa3]">订阅页配置中</span>
                      )
                    ) : (
                      <Link href={link.href} className="text-[14px] text-[#3f3f46] transition-colors hover:text-[#1d4ed8]">
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-8 flex flex-col items-start justify-between gap-3 border-t border-[#e6e6ea] pt-5 text-[13px] text-[#74747d] md:flex-row md:items-center">
          <p>© 2026 soundwave · 采样社区</p>
          <div className="flex gap-4">
            <span>微信</span>
            <span>微博</span>
            <span>哔哩哔哩</span>
            <span>小红书</span>
          </div>
          <p>上海 · 全球</p>
        </div>
      </div>
    </footer>
  );
}

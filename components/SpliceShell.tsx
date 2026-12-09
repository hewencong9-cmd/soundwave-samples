"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUpRight, AudioLines, CreditCard, Heart, Menu, Package, Search, Sparkles, Upload, UserRound, X } from "lucide-react";
import { AFDIAN_READY } from "@/lib/afdian";
import { useAdmin } from "@/lib/useAdmin";
import { useMembershipStore } from "@/stores/membershipStore";
import { useAuthStore } from "@/stores/authStore";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AdminBadge } from "@/components/AdminBadge";

const browse = [
  { label: "采样库", href: "/sounds", icon: AudioLines },
  { label: "采样包", href: "/packs", icon: Package },
  { label: "订阅", href: "/pricing", icon: CreditCard },
];

const personal = [
  { label: "我的收藏", href: "/favorites", icon: Heart },
  { label: "我的账户", href: "/account", icon: UserRound },
];

const pageTitles: Record<string, string> = {
  "/sounds": "采样库",
  "/packs": "采样包",
  "/pricing": "订阅",
  "/favorites": "我的收藏",
  "/account": "我的账户",
  "/login": "登录",
  "/upload": "上传采样",
};

export function SpliceShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const isMember = useMembershipStore((state) => state.member);
  const user = useAuthStore((state) => state.user);
  const admin = useAdmin();

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const keyword = query.trim();
    router.push(keyword ? `/sounds?q=${encodeURIComponent(keyword)}` : "/sounds");
  };

  return (
    <div className="min-h-screen bg-app text-ink">
      {menuOpen && (
        <div className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm lg:hidden" onClick={() => setMenuOpen(false)} />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[236px] flex-col border-r border-line bg-card transition-transform duration-300 lg:translate-x-0 ${
          menuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Link href="/sounds" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center gap-[2px] rounded-[6px] bg-accent">
              <i className="h-2 w-[2px] rounded-full bg-white" />
              <i className="h-4 w-[2px] rounded-full bg-white" />
              <i className="h-3 w-[2px] rounded-full bg-white" />
              <i className="h-5 w-[2px] rounded-full bg-white" />
            </span>
            <span className="text-[17px] font-bold tracking-[-0.04em]">soundwave</span>
          </Link>
          <button onClick={() => setMenuOpen(false)} aria-label="关闭菜单" className="text-muted lg:hidden">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <p className="px-3 pb-2 pt-4 text-[11px] font-semibold tracking-[0.18em] text-faint">浏览</p>
          <nav className="space-y-0.5">
            {browse.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-9 items-center gap-2.5 rounded-[6px] px-3 text-[14px] transition-colors ${
                    active ? "bg-active font-semibold text-ink" : "text-mid hover:bg-subtle-2 hover:text-ink"
                  }`}
                >
                  <Icon className={`size-4 ${active ? "text-accent-ink" : ""}`} />
                  {item.label}
                  {active && <i className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />}
                </Link>
              );
            })}
          </nav>

          <p className="px-3 pb-2 pt-6 text-[11px] font-semibold tracking-[0.18em] text-faint">我的</p>
          <nav className="space-y-0.5">
            {personal.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-9 items-center gap-2.5 rounded-[6px] px-3 text-[14px] transition-colors ${
                    active ? "bg-active font-semibold text-ink" : "text-mid hover:bg-subtle-2 hover:text-ink"
                  }`}
                >
                  <Icon className={`size-4 ${active ? "text-accent-ink" : ""}`} />
                  {item.label}
                  {active && <i className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />}
                </Link>
              );
            })}
          </nav>

          {admin && (
            <>
              <p className="px-3 pb-2 pt-6 text-[11px] font-semibold tracking-[0.18em] text-faint">管理</p>
              <nav className="space-y-0.5">
                <Link
                  href="/upload"
                  title="仅管理员可用"
                  className={`flex h-9 items-center gap-2.5 rounded-[6px] px-3 text-[14px] transition-colors ${
                    pathname === "/upload"
                      ? "bg-active font-semibold text-ink"
                      : "text-mid hover:bg-subtle-2 hover:text-ink"
                  }`}
                >
                  <Upload className={`size-4 ${pathname === "/upload" ? "text-accent-ink" : ""}`} />
                  上传采样
                  <AdminBadge className="ml-auto" />
                </Link>
              </nav>
            </>
          )}
        </div>

        <div className="border-t border-line p-3">
          <div className="rounded-[10px] border border-line bg-card p-3">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-accent-ink">
              <Sparkles className="size-3.5" />
              订阅在爱发电
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              免费采样直接下载；订阅会员后每月 45 次下载，已下载永久可用。</p>
            {AFDIAN_READY ? (
              <Link
                href="/pricing"
                className="mt-2.5 flex h-8 items-center justify-center gap-1 rounded-[6px] bg-accent text-[12px] font-bold text-white transition-colors hover:bg-accent-strong"
              >
                {isMember ? "会员已解锁" : "选择订阅方案"}
                <ArrowUpRight className="size-3" />
              </Link>
            ) : (
              <span className="mt-2.5 flex h-8 cursor-not-allowed items-center justify-center rounded-[6px] bg-accent-soft text-[12px] font-semibold text-accent-ink">
                订阅页配置中
              </span>
            )}
          </div>
          <p className="mt-3 px-1 text-[11px] leading-relaxed text-faint">
            本站只提供试听与免费采样。付款、发票和会员下载由爱发电提供。</p>
        </div>
      </aside>

      <div className="lg:pl-[236px]">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-card/90 px-4 backdrop-blur-xl md:px-6">
          <button onClick={() => setMenuOpen(true)} aria-label="打开菜单" className="flex h-8 w-8 items-center justify-center rounded-[6px] text-mid hover:bg-subtle-2 lg:hidden">
            <Menu className="size-5" />
          </button>
          <Link href="/sounds" aria-label="回到采样库" className="flex h-8 w-8 shrink-0 items-center justify-center gap-[2px] rounded-[6px] bg-accent lg:hidden">
            <i className="h-2 w-[2px] rounded-full bg-white" />
            <i className="h-4 w-[2px] rounded-full bg-white" />
            <i className="h-3 w-[2px] rounded-full bg-white" />
            <i className="h-5 w-[2px] rounded-full bg-white" />
          </Link>

          <div className="hidden w-28 shrink-0 items-center gap-1.5 text-[13px] text-faint md:flex">
            <span>浏览</span>
            <span className="text-fainter">/</span>
            <span className="font-semibold text-ink">{pageTitles[pathname] ?? "采样库"}</span>
          </div>

          <form onSubmit={submitSearch} className="flex h-9 min-w-0 max-w-[520px] flex-1 items-center gap-2 rounded-[6px] border border-line-strong bg-card px-3 transition-colors focus-within:border-accent">
            <Search className="size-4 shrink-0 text-faint" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索采样、采样包或风格…"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint"
            />
            <kbd className="hidden rounded border border-line-strong bg-subtle-soft px-1.5 py-0.5 text-[11px] text-faint sm:block">/</kbd>
          </form>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ThemeToggle />
            <Link
              href={user ? "/account" : "/login"}
              aria-label={user ? "我的账户" : "登录"}
              className="flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-semibold text-mid hover:bg-subtle-2 hover:text-ink"
            >
              <UserRound className="size-4" />
              <span className="hidden sm:inline">{user ? user.name : "登录"}</span>
            </Link>
          </div>
        </header>

        <main className="min-h-[calc(100vh-64px)] pb-[72px] lg:pb-0">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 flex h-[56px] items-stretch border-t border-line bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
        {[
          { href: "/sounds", label: "浏览", icon: AudioLines },
          { href: "/favorites", label: "收藏", icon: Heart },
          { href: user ? "/account" : "/login", label: user ? "我的" : "登录", icon: UserRound },
        ].map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href !== "/sounds" && pathname.startsWith(item.href));
          return (
            <Link
              key={item.label}
              href={item.href}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                active ? "text-accent-ink" : "text-faint"
              }`}
            >
              <Icon className="size-5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

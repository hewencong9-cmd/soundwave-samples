"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, KeyRound } from "lucide-react";
import { getCloudbaseAuth } from "@/lib/cloudbase/client";
import { useAuthStore } from "@/stores/authStore";
import { AdminBadge } from "@/components/AdminBadge";

export function AdminUidCard() {
  const user = useAuthStore((state) => state.user);
  const [uid, setUid] = useState("");
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    let active = true;
    let tries = 0;
    const timer = window.setInterval(() => {
      const value = getCloudbaseAuth().currentUser?.uid ?? "";
      if (active && value) {
        setUid(value);
        window.clearInterval(timer);
        return;
      }
      tries += 1;
      if (tries > 30) window.clearInterval(timer);
    }, 300);
    const value = getCloudbaseAuth().currentUser?.uid ?? "";
    if (value) setUid(value);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const fallback = user?.id && !user.id.includes("@") ? user.id : "";
  const display = uid || fallback;

  const copy = useCallback(async () => {
    if (!display) return;
    try {
      await navigator.clipboard.writeText(display);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setManual(true);
    }
  }, [display]);

  return (
    <div className="mx-auto mt-4 max-w-[1100px] px-4 md:px-6">
      <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line bg-card p-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
          <KeyRound className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[12px] font-semibold text-soft">
            我的管理员 UID
            <AdminBadge />
          </p>
          <p className="mt-0.5 break-all font-mono text-[11px] text-muted">
            {display || (user?.email ? `还没有读到 uid（当前登录 ${user.email}），请重新登录后再打开本页` : "正在读取登录账号…")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          disabled={!display}
          title="仅管理员可用"
          className="flex h-8 items-center gap-1.5 rounded-[6px] border border-accent-line bg-card px-3 text-[12px] font-semibold text-accent-ink hover:border-accent disabled:opacity-50"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          <AdminBadge />
          {copied ? "已复制" : "复制我的 UID"}
        </button>
        <Link
          href="/upload/guide"
          title="仅管理员可用"
          className="inline-flex items-center gap-1 text-[12px] font-semibold text-success-ink hover:underline"
        >
          <AdminBadge />
          云存储配置说明
        </Link>
        {manual && (
          <input
            readOnly
            value={display}
            onFocus={(event) => event.currentTarget.select()}
            className="h-8 w-full rounded-[5px] border border-line-strong bg-subtle-soft px-2 font-mono text-[11px] text-soft"
          />
        )}
      </div>
      <p className="mt-1 px-1 text-[10px] leading-relaxed text-faint">
        把这个 uid 填进云存储安全规则的 write 条件里：只有这个账号能写入，其他人只能读取。
      </p>
    </div>
  );
}

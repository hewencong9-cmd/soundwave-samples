"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, LogIn, ShieldAlert } from "lucide-react";
import { unlockAdmin } from "@/lib/useAdmin";
import { useAuthStore } from "@/stores/authStore";

export function AdminGate() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const hydrated = useAuthStore((state) => state.hydrated);
  const [state, setState] = useState<"checking" | "denied">("checking");
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!hydrated) return;
    if (!user) {
      setState("denied");
      return;
    }
    let active = true;
    unlockAdmin().then((ok) => {
      if (!active) return;
      if (ok) router.refresh();
      else setState("denied");
    });
    return () => {
      active = false;
    };
  }, [hydrated, user?.id, router]);

  const retry = async () => {
    setRetrying(true);
    const ok = await unlockAdmin();
    setRetrying(false);
    if (ok) router.refresh();
    else setState("denied");
  };

  return (
    <div className="mx-auto max-w-[520px] px-4 py-20 text-center">
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
        {state === "checking" ? <Loader2 className="size-6 animate-spin" /> : <ShieldAlert className="size-6" />}
      </span>
      <h1 className="mt-4 text-[22px] font-bold tracking-[-0.03em]">
        {state === "checking" ? "正在确认管理员身份…" : "这里是管理员专用页面"}
      </h1>
      {state === "denied" && (
        <>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            {user
              ? `当前登录账号 ${user.email || user.name} 没有上传权限。请用管理员邮箱登录后再试。`
              : "上传采样需要对站点管理员开放，请先用管理员邮箱登录。"}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <Link
              href="/sounds"
              className="flex h-9 items-center rounded-[6px] border border-line-strong bg-card px-4 text-[13px] font-semibold text-soft hover:border-line-hover"
            >
              回到采样库
            </Link>
            {user ? (
              <button
                onClick={retry}
                disabled={retrying}
                className="flex h-9 items-center gap-1.5 rounded-[6px] bg-accent px-4 text-[13px] font-semibold text-white hover:bg-accent-strong disabled:opacity-60"
              >
                {retrying && <Loader2 className="size-4 animate-spin" />}
                重新检测
              </button>
            ) : (
              <Link
                href="/login"
                className="flex h-9 items-center gap-1.5 rounded-[6px] bg-accent px-4 text-[13px] font-semibold text-white hover:bg-accent-strong"
              >
                <LogIn className="size-4" />
                登录
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}

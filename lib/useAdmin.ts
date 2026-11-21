"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { getCloudbaseAuth } from "@/lib/cloudbase/client";
import { useAuthStore } from "@/stores/authStore";

interface SessionWithToken {
  access_token?: string;
}

const CACHE_MS = 60 * 1000;

let cache: { value: boolean; at: number; userId?: string } | null = null;
let pending: { userId?: string; promise: Promise<boolean> } | null = null;

async function readAdminCookie(): Promise<boolean> {
  try {
    const response = await fetch("/api/admin/session", { cache: "no-store" });
    if (!response.ok) return false;
    const data = await response.json();
    return Boolean(data?.admin);
  } catch {
    return false;
  }
}

/** 用当前 CloudBase 登录态向服务端换取管理员会话 */
export async function unlockAdmin(): Promise<boolean> {
  try {
    const { data } = await getCloudbaseAuth().getSession();
    const token = (data.session as SessionWithToken | null)?.access_token;
    if (!token) return false;
    const response = await fetch("/api/admin/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) return false;
    const payload = await response.json();
    return Boolean(payload?.admin);
  } catch {
    return false;
  }
}

export function clearAdminCache(value = false): void {
  cache = { value, at: Date.now() };
}

function resolveAdmin(userId?: string): Promise<boolean> {
  if (cache && cache.userId === userId && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.value);
  if (pending && pending.userId === userId) return pending.promise;
  const entry = {
    userId,
    promise: (async () => {
      if (await readAdminCookie()) return true;
      return unlockAdmin();
    })()
      .then((value) => {
        cache = { value, at: Date.now(), userId };
        return value;
      })
      .finally(() => {
        if (pending === entry) pending = null;
      }),
  };
  pending = entry;
  return entry.promise;
}

/** 侧边栏等位置用来判断是否显示管理员入口 */
export function useAdmin(): boolean {
  const pathname = usePathname();
  const user = useAuthStore((state) => state.user);
  const hydrated = useAuthStore((state) => state.hydrated);
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    const handleCleared = () => {
      cache = { value: false, at: Date.now() };
      setAdmin(false);
    };
    window.addEventListener("sw:admin-cleared", handleCleared);
    return () => window.removeEventListener("sw:admin-cleared", handleCleared);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (!user) {
      setAdmin(cache && cache.userId === undefined ? cache.value : false);
      return;
    }
    let active = true;
    resolveAdmin(user.id).then((value) => {
      if (active) setAdmin(value);
    });
    return () => {
      active = false;
    };
  }, [pathname, user?.id, hydrated]);

  return admin;
}

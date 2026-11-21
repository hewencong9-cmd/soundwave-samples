"use client";

import { useEffect } from "react";
import { useAuthStore } from "@/stores/authStore";
import { useMembershipStore } from "@/stores/membershipStore";

/** 启动时恢复本地会话、收藏与上传记录，并检查会员状态 */
export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    void useAuthStore.getState().hydrate();
    void useMembershipStore.getState().refresh();

    // 从爱发电付款回到浏览器时，自动再确认一次会员状态
    const onFocus = () => {
      void useMembershipStore.getState().refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  return <>{children}</>;
}

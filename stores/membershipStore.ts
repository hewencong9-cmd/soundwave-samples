"use client";

import { create } from "zustand";

interface VerifyResult {
  ok: boolean;
  message?: string;
}

interface MembershipState {
  ready: boolean;
  loading: boolean;
  member: boolean;
  expiresAt: string | null;
  planId: string | null;
  refresh: () => Promise<void>;
  verify: (orderNo: string) => Promise<VerifyResult>;
}

export const useMembershipStore = create<MembershipState>((set) => ({
  ready: false,
  loading: false,
  member: false,
  expiresAt: null,
  planId: null,

  refresh: async () => {
    set({ loading: true });
    try {
      const response = await fetch("/api/membership", { cache: "no-store" });
      const data = (await response.json()) as {
        member?: boolean;
        expiresAt?: string | null;
        planId?: string | null;
      };
      set({
        ready: true,
        loading: false,
        member: Boolean(data.member),
        expiresAt: data.expiresAt ?? null,
        planId: data.planId ?? null,
      });
    } catch {
      set({ ready: true, loading: false });
    }
  },

  verify: async (orderNo) => {
    set({ loading: true });
    try {
      const response = await fetch("/api/membership/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNo }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        message?: string;
        expiresAt?: string;
        planId?: string;
      };
      if (response.ok && data.ok) {
        set({
          ready: true,
          loading: false,
          member: true,
          expiresAt: data.expiresAt ?? null,
          planId: data.planId ?? null,
        });
        return { ok: true };
      }
      set({ loading: false });
      return { ok: false, message: data.message ?? "验证失败，请确认订单号" };
    } catch {
      set({ loading: false });
      return { ok: false, message: "网络异常，请稍后重试" };
    }
  },
}));

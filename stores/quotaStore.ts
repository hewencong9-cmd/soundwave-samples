"use client";

import { create } from "zustand";
import type { QuotaSnapshot } from "@/lib/quota";

interface QuotaState {
  ready: boolean;
  loading: boolean;
  snapshot: QuotaSnapshot | null;
  error: string | null;
  refresh: () => Promise<void>;
  apply: (snapshot: QuotaSnapshot | null | undefined) => void;
}

export const useQuotaStore = create<QuotaState>((set) => ({
  ready: false,
  loading: false,
  snapshot: null,
  error: null,

  refresh: async () => {
    set({ loading: true });
    try {
      const response = await fetch("/api/download/quota", { cache: "no-store" });
      const data = (await response.json()) as { ok?: boolean; snapshot?: QuotaSnapshot; message?: string };
      if (response.ok && data.ok && data.snapshot) {
        set({ ready: true, loading: false, snapshot: data.snapshot, error: null });
        return;
      }
      set({ ready: true, loading: false, error: data.message ?? "额度读取失败" });
    } catch {
      set({ ready: true, loading: false, error: "网络异常，额度读取失败" });
    }
  },

  apply: (snapshot) => {
    if (snapshot) set({ ready: true, snapshot, error: null });
  },
}));

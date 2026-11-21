"use client";

import { create } from "zustand";
import { getCloudbaseAuth } from "@/lib/cloudbase/client";
import { ensureAccountKey, loadProfile, patchProfile } from "@/lib/cloudbase/db";
import { ACCOUNT_COOKIE, accountMarker } from "@/lib/account";
import type { User } from "@/lib/user";
import { useCollectionStore } from "@/stores/collectionStore";
import { useMembershipStore } from "@/stores/membershipStore";

interface CloudbaseUser {
  id?: string;
  uid?: string;
  email?: string;
  username?: string;
  name?: string;
  nickname?: string;
  created_at?: string;
}

function baseUser(raw: CloudbaseUser): User {
  return {
    id: raw.uid ?? raw.id ?? raw.email ?? "",
    name: raw.nickname?.trim() || raw.name?.trim() || raw.username?.trim() || raw.email?.split("@")[0] || "制作人",
    email: raw.email ?? "",
    createdAt: raw.created_at ?? new Date().toISOString(),
  };
}

function writeAccountCookie(accountKey: string | null): void {
  if (typeof document === "undefined") return;
  if (accountKey) {
    document.cookie = `${ACCOUNT_COOKIE}=${accountMarker(accountKey)}; path=/; max-age=31536000; samesite=lax`;
  } else {
    document.cookie = `${ACCOUNT_COOKIE}=; path=/; max-age=0; samesite=lax`;
  }
}

/** 读取云端昵称与交易密钥，组合出最终用户信息 */
async function withProfile(base: User): Promise<User> {
  if (!base.id) return base;
  const profile = await loadProfile(base.id);
  const accountKey = await ensureAccountKey(base.id);
  writeAccountCookie(accountKey);
  const nickname = profile?.nickname?.trim();
  return nickname ? { ...base, name: nickname } : base;
}

function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("already_exists") || lower.includes("已存在")) return "这个邮箱已经注册过，直接登录即可";
  if (lower.includes("password_too_weak")) return "密码强度不足，请换一个更复杂的密码";
  if (lower.includes("resource_exhausted") || lower.includes("too many")) return "操作太频繁，请稍后重试";
  if (lower.includes("invalid_argument")) return "邮箱或验证码格式不正确";
  if (lower.includes("invalid login") || lower.includes("invalid credentials")) return "邮箱或密码不正确";
  if (lower.includes("does not match") || (lower.includes("invalid") && lower.includes("code"))) return "验证码不正确或已失效，请重新获取";
  if (lower.includes("otp") && lower.includes("expired")) return "验证码已过期，请重新获取";
  return message;
}

let pendingVerify: ((params: { token: string }) => Promise<{
  data?: { user?: CloudbaseUser | null; session?: { user?: CloudbaseUser | null } | null };
  error?: { message: string } | null;
}>) | null = null;

interface AuthState {
  user: User | null;
  hydrated: boolean;
  login: (email: string, password: string) => Promise<void>;
  requestSignUpCode: (email: string, password: string) => Promise<void>;
  confirmSignUp: (code: string) => Promise<void>;
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>;
  updateNickname: (nickname: string) => Promise<void>;
  logout: () => Promise<void>;
  hydrate: () => Promise<void>;
}

let listening = false;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  hydrated: false,

  hydrate: async () => {
    const auth = getCloudbaseAuth();
    try {
      const { data } = await auth.getSession();
      const raw = data.session?.user;
      const nextUser = raw ? await withProfile(baseUser(raw)) : null;
      set({ user: nextUser, hydrated: true });
      await useCollectionStore.getState().hydrate(nextUser);
    } catch {
      set({ user: null, hydrated: true });
      writeAccountCookie(null);
      await useCollectionStore.getState().hydrate(null);
    }

    if (!listening) {
      listening = true;
      auth.onAuthStateChange((_event, session) => {
        void (async () => {
          const raw = session?.user;
          const nextUser = raw ? await withProfile(baseUser(raw)) : null;
          set({ user: nextUser, hydrated: true });
          if (!nextUser) writeAccountCookie(null);
        })();
      });
    }
  },

  login: async (email, password) => {
    const auth = getCloudbaseAuth();
    const { data, error } = await auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(translateAuthError(error.message));
    const raw = data?.user ?? data?.session?.user ?? null;
    if (!raw) throw new Error("登录失败，请重试");
    const nextUser = await withProfile(baseUser(raw));
    set({ user: nextUser });
    await useCollectionStore.getState().hydrate(nextUser);
    await useMembershipStore.getState().refresh();
  },

  requestSignUpCode: async (email, password) => {
    const clean = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error("请输入有效的邮箱地址");
    if (password.length < 8) throw new Error("密码至少 8 位，且需包含大小写字母、数字、符号中的三类");

    const auth = getCloudbaseAuth();
    const result = await auth.signUp({ email: clean, password });
    if (result.error) throw new Error(translateAuthError(result.error.message));
    if (!result.data?.verifyOtp) throw new Error("验证码发送失败，请稍后重试");
    pendingVerify = result.data.verifyOtp;
  },

  confirmSignUp: async (code) => {
    if (!pendingVerify) throw new Error("请先获取验证码");
    const result = await pendingVerify({ token: code.trim() });
    if (result.error) throw new Error(translateAuthError(result.error.message));
    const raw = result.data?.user ?? result.data?.session?.user ?? null;
    if (!raw) throw new Error("验证失败，请重试");
    pendingVerify = null;
    const nextUser = await withProfile(baseUser(raw));
    set({ user: nextUser });
    await useCollectionStore.getState().hydrate(nextUser);
    await useMembershipStore.getState().refresh();
  },

  changePassword: async (oldPassword, newPassword) => {
    if (newPassword.length < 8) throw new Error("新密码至少 8 位，且需包含大小写字母、数字、符号中的三类");
    const auth = getCloudbaseAuth();
    const result = await auth.resetPasswordForOld({ old_password: oldPassword, new_password: newPassword });
    if (result.error) throw new Error(translateAuthError(result.error.message));
  },

  updateNickname: async (nickname) => {
    const current = get().user;
    if (!current) throw new Error("请先登录");
    const clean = nickname.trim();
    if (clean.length < 2 || clean.length > 20) throw new Error("昵称需要 2–20 个字符");
    await patchProfile(current.id, { nickname: clean });
    set({ user: { ...current, name: clean } });
  },

  logout: async () => {
    const auth = getCloudbaseAuth();
    await auth.signOut();
    await fetch("/api/admin/session", { method: "DELETE" }).catch(() => null);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("sw:admin-cleared"));
    set({ user: null });
    writeAccountCookie(null);
    await useCollectionStore.getState().hydrate(null);
    await useMembershipStore.getState().refresh();
  },
}));

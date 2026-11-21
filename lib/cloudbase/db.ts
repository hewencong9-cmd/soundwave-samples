"use client";

import { getCloudbaseApp } from "@/lib/cloudbase/client";
import { createAccountKey } from "@/lib/account";

export interface CloudProfile {
  nickname?: string;
  favorites?: string[];
  accountKey?: string;
  updatedAt?: string;
}

interface DocRef {
  get(): Promise<{ data: unknown }>;
  set(data: Record<string, unknown>): Promise<unknown>;
}

interface Db {
  collection(name: string): { doc(id: string): DocRef };
}

function getDb(): Db {
  const app = getCloudbaseApp() as unknown as { database(): Db };
  return app.database();
}

function docRef(userId: string): DocRef {
  return getDb().collection("sw_profiles").doc(userId);
}

/** 读取账号云端资料，失败返回 null */
export async function loadProfile(userId: string): Promise<CloudProfile | null> {
  try {
    const result = await docRef(userId).get();
    const raw = result?.data;
    const doc = Array.isArray(raw) ? raw[0] : raw;
    if (!doc || typeof doc !== "object") return {};
    return doc as CloudProfile;
  } catch {
    return null;
  }
}

/** 合并写入账号云端资料，失败时记录日志（不影响本地） */
export async function patchProfile(userId: string, patch: Partial<CloudProfile>): Promise<void> {
  try {
    const current = (await loadProfile(userId)) ?? {};
    const merged = { ...current, ...patch };
    // 只写业务字段，_id / _openid 等系统字段不能回写
    const payload: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (merged.nickname !== undefined) payload.nickname = merged.nickname;
    if (merged.favorites !== undefined) payload.favorites = merged.favorites;
    if (merged.accountKey !== undefined) payload.accountKey = merged.accountKey;
    await docRef(userId).set(payload);
  } catch (error) {
    console.error("[profile] 写入账号资料失败", error);
  }
}

/**
 * 取账号的交易密钥，没有就生成一个存入云端资料。
 * 订单留言只带这个随机密钥，别人猜不到，也无法冒充。
 */
export async function ensureAccountKey(userId: string): Promise<string | null> {
  try {
    const profile = await loadProfile(userId);
    const existing = profile?.accountKey;
    if (existing && /^[a-f0-9]{32}$/i.test(existing)) return existing.toLowerCase();
    const key = createAccountKey();
    await patchProfile(userId, { accountKey: key });
    return key;
  } catch {
    return null;
  }
}

export async function loadCloudFavorites(userId: string): Promise<string[] | null> {
  const profile = await loadProfile(userId);
  if (!profile) return null;
  const favorites = profile.favorites;
  if (!Array.isArray(favorites)) return [];
  return favorites.filter((item): item is string => typeof item === "string");
}

export async function saveCloudFavorites(userId: string, favorites: string[]): Promise<void> {
  await patchProfile(userId, { favorites });
}

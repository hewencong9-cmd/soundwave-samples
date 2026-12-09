"use client";

import cloudbase from "@cloudbase/js-sdk";

interface CloudbaseUser {
  id?: string;
  uid?: string;
  email?: string;
  username?: string;
  name?: string;
  created_at?: string;
}

interface CloudbaseSession {
  user?: CloudbaseUser | null;
}

interface VerifyOtp {
  (params: { token: string }): Promise<{
    data?: { user?: CloudbaseUser | null; session?: { user?: CloudbaseUser | null } | null };
    error?: { message: string } | null;
  }>;
}

export interface CloudbaseAuth {
  /** 当前登录用户，CloudBase 身份认证在客户端直接提供该字段 */
  currentUser?: CloudbaseUser | null;
  getSession(): Promise<{ data: { session: CloudbaseSession | null }; error: { message: string } | null }>;
  signUp(params: { email: string; password: string }): Promise<{
    data?: { verifyOtp?: VerifyOtp };
    error?: { message: string } | null;
  }>;
  signInWithPassword(params: { email?: string; username?: string; password: string }): Promise<{
    data?: { user?: CloudbaseUser | null; session?: CloudbaseSession | null };
    error?: { message: string } | null;
  }>;
  signOut(): Promise<unknown>;
  resetPasswordForOld(params: { old_password: string; new_password: string }): Promise<{
    data?: unknown;
    error?: { message: string } | null;
  }>;
  onAuthStateChange(callback: (event: string, session: CloudbaseSession | null) => void): unknown;
}

const ENV_ID = process.env.NEXT_PUBLIC_CLOUDBASE_ENV ?? "";
const ACCESS_KEY = process.env.NEXT_PUBLIC_CLOUDBASE_PUBLISHABLE_KEY ?? "";
const REGION = process.env.NEXT_PUBLIC_CLOUDBASE_REGION || "ap-shanghai";

let app: ReturnType<typeof cloudbase.init> | null = null;

export function getCloudbaseApp(): ReturnType<typeof cloudbase.init> {
  if (app) return app;
  app = cloudbase.init({ env: ENV_ID, region: REGION, accessKey: ACCESS_KEY });
  return app;
}

/** CloudBase 身份认证（v2），用用户名 + 密码登录 */
export function getCloudbaseAuth(): CloudbaseAuth {
  return (getCloudbaseApp() as unknown as { auth: CloudbaseAuth }).auth;
}

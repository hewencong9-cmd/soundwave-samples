import crypto from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE = "sw_admin";

const TTL_MS = 180 * 24 * 60 * 60 * 1000;

function secret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.APP_ADMIN_SIGN_KEY ||
    process.env.MEMBERSHIP_SECRET ||
    process.env.APP_MEMBER_SIGN_KEY ||
    process.env.AFDIAN_WEBHOOK_KEY ||
    process.env.APP_AFDIAN_HOOK ||
    ""
  );
}

function authBase(): string {
  const env = process.env.NEXT_PUBLIC_CLOUDBASE_ENV ?? "";
  const region = process.env.NEXT_PUBLIC_CLOUDBASE_REGION || "ap-shanghai";
  return `https://${env}.${region}.tcb-api.tencentcloudapi.com`;
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

/** 向 CloudBase 校验访问令牌，返回令牌对应的邮箱 */
async function emailFromAccessToken(token: string): Promise<string | null> {
  const clean = token.trim();
  if (!clean) return null;
  for (const path of ["/auth/v1/user/me", "/auth/v2/user/me"]) {
    try {
      const response = await fetch(`${authBase()}${path}`, {
        headers: { Authorization: `Bearer ${clean}` },
        cache: "no-store",
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as Record<string, unknown>;
      const nested = payload.user as Record<string, unknown> | undefined;
      const data = payload.data as Record<string, unknown> | undefined;
      const dataUser = data?.user as Record<string, unknown> | undefined;
      const candidates = [payload.email, nested?.email, data?.email, dataUser?.email];
      const email = candidates.find((value) => typeof value === "string" && value.includes("@"));
      if (typeof email === "string") return email.trim().toLowerCase();
    } catch {
      continue;
    }
  }
  return null;
}

/** 用 CloudBase 访问令牌换取管理员身份，仅当邮箱命中 ADMIN_EMAILS 时通过 */
export async function verifyAdminToken(token: string): Promise<boolean> {
  const allowed = adminEmails();
  if (allowed.length === 0) return false;
  const email = await emailFromAccessToken(token);
  return Boolean(email && allowed.includes(email));
}

function sign(exp: number): string {
  return crypto.createHmac("sha256", secret()).update(`admin:${exp}`).digest("hex");
}

export function createAdminCookie(): string {
  const exp = Date.now() + TTL_MS;
  return `${exp}.${sign(exp)}`;
}

export function verifyAdminCookie(token: string | undefined): boolean {
  if (!token) return false;
  const [rawExp, signature] = token.split(".");
  const exp = Number(rawExp);
  if (!Number.isFinite(exp) || exp < Date.now() || !signature) return false;
  if (!secret()) return false;
  const expected = sign(exp);
  if (signature.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export async function isAdminRequest(): Promise<boolean> {
  const store = await cookies();
  return verifyAdminCookie(store.get(ADMIN_COOKIE)?.value);
}

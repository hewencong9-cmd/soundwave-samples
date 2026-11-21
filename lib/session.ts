import { cookies } from "next/headers";

export const SID_COOKIE = "sw_sid";
const SID_PATTERN = /^[a-f0-9]{32}$/;

function createSid(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, "");
}

export function isValidSid(value: string | undefined | null): value is string {
  return typeof value === "string" && SID_PATTERN.test(value);
}

/** 读取当前浏览器的匿名身份（仅限服务端读取） */
export async function readSid(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(SID_COOKIE)?.value;
  return isValidSid(value) ? value : null;
}

/** 读取身份，没有就签发一个（只能在 Route Handler / Server Action 中调用） */
export async function ensureSid(): Promise<string> {
  const store = await cookies();
  const value = store.get(SID_COOKIE)?.value;
  if (isValidSid(value)) return value;

  const sid = createSid();
  store.set(SID_COOKIE, sid, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return sid;
}

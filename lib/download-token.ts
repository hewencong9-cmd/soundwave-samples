import { createHmac, timingSafeEqual } from "node:crypto";

/** 下载链接有效期：5 分钟 */
export const DOWNLOAD_TOKEN_TTL_MS = 5 * 60 * 1000;

export interface DownloadTokenPayload {
  /** 额度归属账号 */
  o: string;
  /** 过期时间戳（毫秒） */
  e: number;
  /** sample：单条采样；pack：整包 zip；midi：包级 MIDI zip */
  k: "sample" | "pack" | "midi";
  /** k=sample 时的采样 id */
  id?: string;
  /** k=pack / k=midi 时的采样包名称 */
  p?: string;
}

function getSecret(): string {
  return (
    process.env.DOWNLOAD_SECRET ||
    process.env.MEMBERSHIP_SECRET ||
    process.env.APP_MEMBER_SIGN_KEY ||
    process.env.AFDIAN_WEBHOOK_KEY ||
    process.env.ADMIN_SESSION_SECRET ||
    (process.env.NODE_ENV !== "production" ? "soundwave-dev-download" : "")
  );
}

function sign(body: string): string {
  return createHmac("sha256", getSecret()).update(body).digest("base64url");
}

export function signDownloadToken(payload: DownloadTokenPayload): string {
  if (!getSecret()) throw new Error("缺少下载签名密钥：请配置 DOWNLOAD_SECRET 或 MEMBERSHIP_SECRET");
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyDownloadToken(token: string | null | undefined): DownloadTokenPayload | null {
  if (!token || !getSecret()) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as DownloadTokenPayload;
    if (!payload || typeof payload.o !== "string" || typeof payload.e !== "number") return null;
    if (payload.e <= Date.now()) return null;
    if (payload.k !== "sample" && payload.k !== "pack" && payload.k !== "midi") return null;
    return payload;
  } catch {
    return null;
  }
}

export function buildDownloadUrl(payload: DownloadTokenPayload): string {
  return `/api/download/file?token=${encodeURIComponent(signDownloadToken(payload))}`;
}

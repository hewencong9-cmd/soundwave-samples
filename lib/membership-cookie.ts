import { createHmac, timingSafeEqual } from "node:crypto";

export const MEMBER_COOKIE = "sw_member";

export interface MemberClaims {
  sid: string;
  planId: string;
  orderNo: string;
  expiresAt: string;
}

function getSecret(): string {
  return (
    process.env.MEMBERSHIP_SECRET ||
    process.env.APP_MEMBER_SIGN_KEY ||
    process.env.AFDIAN_WEBHOOK_KEY ||
    process.env.APP_AFDIAN_HOOK ||
    ""
  );
}

function sign(body: string): string {
  return createHmac("sha256", getSecret()).update(body).digest("base64url");
}

export function signClaims(claims: MemberClaims): string {
  const body = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

/** 校验签名并确认属于当前浏览器身份、且未过期 */
export function verifyClaims(token: string | undefined | null, sid: string): MemberClaims | null {
  if (!token || !getSecret()) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as MemberClaims;
    if (claims.sid !== sid) return null;
    if (!claims.expiresAt || Date.parse(claims.expiresAt) <= Date.now()) return null;
    return claims;
  } catch {
    return null;
  }
}

export function cookieMaxAge(expiresAt: string): number {
  return Math.max(3600, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000) + 86400);
}

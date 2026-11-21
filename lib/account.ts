export const ACCOUNT_COOKIE = "sw_acct";

/** 账号在爱发电订单留言里的标记，密钥由服务端随机生成并存在账号资料里 */
export function accountMarker(accountKey: string): string {
  return `k-${accountKey}`;
}

export function readAccountMarker(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(/k-[a-f0-9]{32}/i);
  return match ? match[0].toLowerCase() : null;
}

export function createAccountKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

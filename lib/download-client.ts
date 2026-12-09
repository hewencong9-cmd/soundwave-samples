import type { QuotaSnapshot } from "@/lib/quota";

export interface DownloadResult {
  ok: boolean;
  url?: string;
  cost?: number;
  snapshot?: QuotaSnapshot;
  error?: string;
  message?: string;
}

export type DownloadRequest =
  | { kind: "sample"; id: string }
  | { kind: "pack"; pack: string }
  | { kind: "midi"; pack: string };

/** 向服务端申请下载：校验会员、原子扣减额度并换取 5 分钟签名链接 */
export async function requestDownload(body: DownloadRequest): Promise<DownloadResult> {
  try {
    const response = await fetch("/api/download/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const data = (await response.json()) as DownloadResult & { ok?: boolean };
    if (response.ok && data.ok && data.url) {
      return { ok: true, url: data.url, cost: data.cost ?? 0, snapshot: data.snapshot };
    }
    return {
      ok: false,
      error: data.error ?? "download_failed",
      message: data.message ?? "下载失败，请稍后再试",
      cost: data.cost,
      snapshot: data.snapshot,
    };
  } catch {
    return { ok: false, error: "network", message: "网络异常，请稍后重试" };
  }
}

/** 用签名链接触发浏览器下载 */
export function openDownloadUrl(url: string): void {
  window.location.href = url;
}

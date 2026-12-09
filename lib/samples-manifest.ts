import type { ImportedSample } from "@/lib/import-store";

/** 采样清单在云存储里的固定路径（公开读、仅管理员可写） */
export const MANIFEST_CLOUD_PATH = "samples/manifest.json";

/** 默认存储桶，可用 NEXT_PUBLIC_CLOUDBASE_BUCKET 覆盖 */
const BUCKET = process.env.NEXT_PUBLIC_CLOUDBASE_BUCKET || "7361-sad666666-d1g0r6r8w3de4da4e-1472053846";

export function manifestUrl(): string {
  return `https://${BUCKET}.tcb.qcloud.la/${MANIFEST_CLOUD_PATH}`;
}

/** 读取云端清单；不存在或格式异常时返回 null，由调用方回退到构建期 JSON */
export async function fetchManifest(): Promise<ImportedSample[] | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    // 存储桶域名前面有 CDN，no-store 不一定能穿透；带上时间戳查询串强制回源，避免读到旧清单
    const response = await fetch(`${manifestUrl()}?t=${Date.now()}`, {
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return null;
    const parsed = (await response.json()) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed as ImportedSample[];
  } catch {
    return null;
  }
}

"use client";

import { getCloudbaseApp } from "@/lib/cloudbase/client";
import { MANIFEST_CLOUD_PATH } from "@/lib/samples-manifest";
import { friendlyUploadError } from "@/lib/client-files";

/**
 * 把采样清单写回云存储（公开读、仅管理员 uid 可写）。
 * 服务端只读云存储，所以补数据 / 手动改分类都由管理员浏览器负责落盘。
 */
export async function writeManifest(
  manifest: unknown[],
  cloudPath: string = MANIFEST_CLOUD_PATH
): Promise<void> {
  try {
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
    await getCloudbaseApp().uploadFile({
      cloudPath,
      filePath: blob as unknown as File,
      headers: { "Content-Type": "application/json" },
    });
  } catch (caught) {
    throw new Error(`清单写入云存储失败：${friendlyUploadError(caught)} 请确认存储规则允许管理员写入后重试。`);
  }
}

/** 回读云端清单（走管理员接口，避免浏览器直连存储桶的缓存与 CORS 问题） */
export async function readManifestForVerify(): Promise<unknown[] | null> {
  try {
    const response = await fetch("/api/admin/manifest", { cache: "no-store" });
    if (!response.ok) return null;
    const payload = (await response.json()) as { manifest?: unknown };
    return Array.isArray(payload.manifest) ? payload.manifest : null;
  } catch {
    return null;
  }
}

/** 写回后回读核对；CDN 可能有短暂延迟，最多重试 5 次 */
export async function waitForManifest(
  matches: (manifest: unknown[]) => boolean
): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 400));
    const latest = await readManifestForVerify();
    if (latest && matches(latest)) return true;
  }
  return false;
}

/** 把 uploadFile 返回的 fileID 转成可直接访问的公开地址 */
export function publicUrlFromFileID(fileID: string): string | null {
  const match = /^cloud:\/\/([^/]+)\/(.+)$/.exec(fileID.trim());
  if (!match) return null;
  const dot = match[1].indexOf(".");
  if (dot <= 0) return null;
  const bucket = match[1].slice(dot + 1);
  const encodedPath = match[2].split("/").map((part) => encodeURIComponent(part)).join("/");
  return `https://${bucket}.tcb.qcloud.la/${encodedPath}`;
}

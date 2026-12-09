import { readImportedSamples, type ImportedSample } from "@/lib/import-store";
import { fetchManifest } from "@/lib/samples-manifest";

/**
 * 采样清单读取：
 * - 生产环境优先读云存储上的 samples/manifest.json（管理员直传后可持久更新）
 * - 读不到时回退到构建期打包的 data/imported-samples.json
 * - 本地开发直接读本地 JSON，方便调试
 */
export async function readSamples(): Promise<ImportedSample[]> {
  if (process.env.NODE_ENV === "production") {
    const remote = await fetchManifest();
    if (remote) return remote;
  }
  return readImportedSamples();
}

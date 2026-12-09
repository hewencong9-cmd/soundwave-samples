import { fetchManifest } from "@/lib/samples-manifest";
import type { ImportedSample } from "@/lib/import-store";
import { matchesPatch, type PackFieldPatch } from "@/lib/pack-field-diff";

export type { PackFieldPatch };

export type PackFieldUpdateResult =
  | {
      ok: true;
      /** 写回后的完整清单（由管理员浏览器写回云存储） */
      manifest: ImportedSample[];
      /** 写回前的完整清单，用于备份 */
      backup: ImportedSample[];
      updated: number;
      total: number;
      backupPath: string;
      changedFields: string[];
    }
  | { ok: false; status: number; error: string };

/**
 * 管理员整包改字段：先拉取线上最新清单，按包名精确匹配，只改 patch 中的字段，
 * 字段 diff 校验通过后返回「写回前备份 + 写回后清单」。
 *
 * 服务端不直接写云存储：@cloudbase/node-sdk 在 standalone 产物里无法被追踪打包，
 * 且存储写入权限由 CloudBase 登录态决定；统一由管理员浏览器（js-sdk）写回，
 * 与上传、删除、改封面、改介绍的既有流程保持一致。
 */
export async function updatePackFields(options: {
  pack: string;
  patch: PackFieldPatch;
  /** 用于错误提示的字段名，例如「风格」 */
  label: string;
}): Promise<PackFieldUpdateResult> {
  const { pack, patch, label } = options;
  const changedFields = Object.keys(patch) as Array<keyof PackFieldPatch>;

  if (!pack) return { ok: false, status: 400, error: "缺少要修改的采样包名称" };
  if (changedFields.length === 0) return { ok: false, status: 400, error: "没有需要修改的字段" };

  // 以线上最新清单为准，避免用旧数据覆盖
  const manifest = await fetchManifest();
  if (!manifest) {
    return { ok: false, status: 502, error: `读取云端采样清单失败，已中止修改${label}，未做任何修改。` };
  }

  const matched = manifest.filter((sample) => sample && sample.pack === pack);
  if (matched.length === 0) {
    return { ok: false, status: 404, error: "云端清单里没有找到这个采样包" };
  }

  const next = manifest.map((sample) =>
    sample && sample.pack === pack ? { ...sample, ...patch } : sample
  );

  // 写回前先在内存里做字段 diff：除目标字段外有任何变化都不允许写回
  if (!matchesPatch(manifest, next, pack, patch)) {
    return { ok: false, status: 500, error: `内部字段校验失败，已中止修改${label}，未做任何修改。` };
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
  const backupPath = `samples/backups/manifest.${stamp}.pack-${changedFields.join("-")}.json`;

  return {
    ok: true,
    manifest: next,
    backup: manifest,
    updated: matched.length,
    total: next.length,
    backupPath,
    changedFields: changedFields as string[],
  };
}

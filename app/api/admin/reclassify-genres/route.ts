import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { fetchManifest, MANIFEST_CLOUD_PATH } from "@/lib/samples-manifest";
import { uploadCloudBuffer } from "@/lib/cloudbase/server";
import { classifyGenre } from "@/lib/genres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface ManifestRow {
  title?: string;
  pack?: string;
  genre?: string;
}

/**
 * 管理员专用：把采样风格重算为英文并写回云端清单。
 * 只改 genre 一个字段；写之前先把当前线上清单完整备份到 samples/backups/。
 * body: { dryRun?: boolean }，dryRun 只返回统计，不写任何文件。
 */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  let dryRun = false;
  try {
    const body = (await request.json()) as { dryRun?: unknown };
    dryRun = Boolean(body.dryRun);
  } catch {
    dryRun = false;
  }

  const manifest = await fetchManifest();
  if (!manifest) {
    return NextResponse.json({ ok: false, error: "读取云端清单失败" }, { status: 502 });
  }

  const counts: Record<string, number> = {};
  let changed = 0;
  const next = manifest.map((sample) => {
    const row = sample as unknown as ManifestRow;
    const nextGenre = classifyGenre({ title: row.title, pack: row.pack, current: row.genre });
    if ((row.genre ?? "") !== nextGenre) changed += 1;
    counts[nextGenre || "Blank"] = (counts[nextGenre || "Blank"] ?? 0) + 1;
    // 只替换 genre，其余字段原样保留
    return { ...sample, genre: nextGenre };
  });

  if (dryRun) {
    return NextResponse.json({ ok: true, dryRun: true, total: next.length, changed, counts });
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
  const backupPath = `samples/backups/manifest.${stamp}.json`;
  await uploadCloudBuffer(backupPath, Buffer.from(JSON.stringify(manifest, null, 2), "utf8"));
  await uploadCloudBuffer(MANIFEST_CLOUD_PATH, Buffer.from(JSON.stringify(next, null, 2), "utf8"));

  return NextResponse.json({
    ok: true,
    total: next.length,
    changed,
    counts,
    backupPath,
    manifestPath: MANIFEST_CLOUD_PATH,
  });
}

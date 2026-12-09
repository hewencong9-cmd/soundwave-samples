import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { fetchManifest, MANIFEST_CLOUD_PATH } from "@/lib/samples-manifest";
import { matchesRename } from "@/lib/pack-field-diff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 包名长度上限，防止误粘贴超长文本 */
const MAX_PACK_NAME = 80;

function noStore(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * 管理员专用：修改整包名称。
 * 写之前先拉取线上最新清单并完整备份到 samples/backups/；
 * 只把该包所有记录的 pack 字段换成新名字，音频/封面地址与存储路径都不动。
 * body: { pack: string; newName: string }
 */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return noStore({ ok: false, error: "没有管理员权限" }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return noStore({ ok: false, error: "无法读取提交内容" }, 400);
  }

  const pack = String(payload.pack ?? "").trim();
  const newName = String(payload.newName ?? "").trim();

  if (!pack) return noStore({ ok: false, error: "缺少要修改的采样包名称" }, 400);
  if (!newName) return noStore({ ok: false, error: "新包名不能为空" }, 400);
  if (newName.length > MAX_PACK_NAME) {
    return noStore({ ok: false, error: `新包名不能超过 ${MAX_PACK_NAME} 个字符` }, 400);
  }
  if (newName === pack) {
    return noStore({ ok: false, error: "新包名与当前包名相同，无需修改" }, 400);
  }

  // 以线上最新清单为准，避免用旧数据覆盖
  const manifest = await fetchManifest();
  if (!manifest) {
    return noStore({ ok: false, error: "读取云端采样清单失败，已中止改名，未做任何修改。" }, 502);
  }

  const matched = manifest.filter((sample) => sample && sample.pack === pack);
  if (matched.length === 0) {
    return noStore({ ok: false, error: "云端清单里没有找到这个采样包" }, 404);
  }
  if (manifest.some((sample) => sample && sample.pack === newName)) {
    return noStore({ ok: false, error: "已存在同名采样包，请换一个名字，避免两个包混在一起" }, 409);
  }

  // 只替换 pack 字段，其余字段原样保留
  const next = manifest.map((sample) =>
    sample && sample.pack === pack ? { ...sample, pack: newName } : sample,
  );

  // 写回前的内存字段核对：只有目标包的 pack 字段变化
  if (!matchesRename(manifest, next, pack, newName)) {
    return noStore({ ok: false, error: "内部字段校验失败，已中止改名，未做任何修改。" }, 500);
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "");
  const backupPath = `samples/backups/manifest.${stamp}.rename.json`;

  // 由管理员浏览器写回：备份是写回前清单，manifest 是写回后清单
  return noStore({
    ok: true,
    pack,
    newName,
    updated: matched.length,
    total: next.length,
    backupPath,
    manifestPath: MANIFEST_CLOUD_PATH,
    backup: manifest,
    manifest: next,
  });
}

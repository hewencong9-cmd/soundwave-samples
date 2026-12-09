import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { toEnglishGenre } from "@/lib/genres";
import { updatePackFields } from "@/lib/pack-field-update";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 风格名长度上限，防止误粘贴超长文本 */
const MAX_GENRE = 40;

function noStore(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * 管理员专用：把整包所有采样的风格统一改成新值。
 * 写之前先拉取线上最新清单并备份；只改 genre 字段，其他字段一律不动。
 * body: { pack: string; genre: string }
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
  const rawGenre = String(payload.genre ?? "")
    .replace(/\s+/g, " ")
    .trim();

  if (!pack) return noStore({ ok: false, error: "缺少要修改的采样包名称" }, 400);
  if (!rawGenre) return noStore({ ok: false, error: "新风格不能为空" }, 400);
  if (rawGenre.length > MAX_GENRE) {
    return noStore({ ok: false, error: `风格名不能超过 ${MAX_GENRE} 个字符` }, 400);
  }

  // 已知中文风格翻成英文；自定义值原样保留
  const genre = toEnglishGenre(rawGenre) || rawGenre;

  const result = await updatePackFields({ pack, patch: { genre }, label: "风格" });
  if (!result.ok) return noStore({ ok: false, error: result.error }, result.status);

  return noStore({
    ok: true,
    pack,
    genre,
    updated: result.updated,
    total: result.total,
    changedFields: result.changedFields,
    backupPath: result.backupPath,
    manifestPath: "samples/manifest.json",
    // 由管理员浏览器写回：备份是写回前清单，manifest 是写回后清单
    backup: result.backup,
    manifest: result.manifest,
  });
}

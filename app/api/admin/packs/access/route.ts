import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { updatePackFields } from "@/lib/pack-field-update";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noStore(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * 管理员专用：把整包采样在「免费」和「会员专享」之间切换。
 * 只改 free 字段（price 等其它字段保持原样），写回前后都做字段核对。
 * body: { pack: string; free: boolean }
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
  if (!pack) return noStore({ ok: false, error: "缺少要修改的采样包名称" }, 400);
  if (typeof payload.free !== "boolean") {
    return noStore({ ok: false, error: "缺少免费/会员设置" }, 400);
  }

  const free = payload.free;
  const result = await updatePackFields({ pack, patch: { free }, label: "免费/会员设置" });
  if (!result.ok) return noStore({ ok: false, error: result.error }, result.status);

  return noStore({
    ok: true,
    pack,
    free,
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

import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { fetchManifest } from "@/lib/samples-manifest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 管理员读取云端原始清单，用于在浏览器端改写封面后整份写回 */
export async function GET() {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: "没有管理员权限" }, { status: 401 });
  }
  const manifest = await fetchManifest();
  if (!manifest) {
    return NextResponse.json({ error: "云端采样清单读取失败" }, { status: 502 });
  }
  return NextResponse.json({ ok: true, manifest });
}

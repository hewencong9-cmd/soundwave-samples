import { NextResponse } from "next/server";
import { getQuotaSnapshot } from "@/lib/download-service";
import { isStorageConfigError } from "@/lib/cloudbase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await getQuotaSnapshot();
    return NextResponse.json({ ok: true, snapshot }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[download-quota] 读取额度失败", error);
    const configError = isStorageConfigError(error);
    return NextResponse.json(
      {
        ok: false,
        error: configError ? "storage_unconfigured" : "storage",
        message: configError ? error.message : "额度服务暂不可用，请稍后再试",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

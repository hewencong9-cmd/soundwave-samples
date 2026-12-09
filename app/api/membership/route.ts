import { NextResponse } from "next/server";
import { resolveMembership } from "@/lib/membership";
import { isStorageConfigError } from "@/lib/cloudbase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const active = await resolveMembership();
    return NextResponse.json(
      {
        member: Boolean(active),
        expiresAt: active?.expiresAt ?? null,
        planId: active?.planId ?? null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[membership] 读取会员状态失败", error);
    const configError = isStorageConfigError(error);
    return NextResponse.json(
      {
        member: false,
        error: configError ? "storage_unconfigured" : "storage",
        message: configError ? error.message : "会员服务暂不可用，请稍后再试",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

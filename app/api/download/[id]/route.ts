import { NextRequest, NextResponse } from "next/server";
import { authorizeDownload } from "@/lib/download-service";
import { isStorageConfigError } from "@/lib/cloudbase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 兼容旧链接：校验会员与额度后，跳转到 5 分钟有效的签名下载地址。
 * 新页面统一走 POST /api/download/token。
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  let result;
  try {
    result = await authorizeDownload({ kind: "sample", id });
  } catch (error) {
    console.error("[download] 处理下载失败", error);
    const configError = isStorageConfigError(error);
    return NextResponse.json(
      {
        error: configError ? error.message : "额度服务暂不可用，请稍后再试",
        code: configError ? "storage_unconfigured" : "storage",
      },
      { status: 503 }
    );
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.message }, { status: result.status });
  }

  return NextResponse.redirect(new URL(result.url, request.url), 302);
}

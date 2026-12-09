import { NextRequest, NextResponse } from "next/server";
import { authorizeDownload, type AuthorizeInput } from "@/lib/download-service";
import { isStorageConfigError } from "@/lib/cloudbase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface TokenBody {
  kind?: string;
  id?: string;
  pack?: string;
}

export async function POST(request: NextRequest) {
  let body: TokenBody;
  try {
    body = (await request.json()) as TokenBody;
  } catch {
    return NextResponse.json({ ok: false, error: "bad_request", message: "请求格式不正确" }, { status: 400 });
  }

  let input: AuthorizeInput;
  if (body.kind === "pack" || body.kind === "midi") {
    const pack = String(body.pack ?? "").trim();
    if (!pack) {
      return NextResponse.json({ ok: false, error: "bad_request", message: "没有指定采样包" }, { status: 400 });
    }
    input = { kind: body.kind, pack };
  } else {
    const id = String(body.id ?? "").trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "bad_request", message: "没有指定采样" }, { status: 400 });
    }
    input = { kind: "sample", id };
  }

  let result;
  try {
    result = await authorizeDownload(input);
  } catch (error) {
    console.error("[download-token] 签发下载链接失败", error);
    const configError = isStorageConfigError(error);
    return NextResponse.json(
      {
        ok: false,
        error: configError ? "storage_unconfigured" : "storage",
        message: configError ? error.message : "额度服务暂不可用，请稍后再试",
      },
      { status: 503 }
    );
  }

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: result.error,
        message: result.message,
        ...(typeof result.cost === "number" ? { cost: result.cost } : {}),
        ...(result.snapshot ? { snapshot: result.snapshot } : {}),
      },
      { status: result.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { ok: true, url: result.url, cost: result.cost, snapshot: result.snapshot },
    { headers: { "Cache-Control": "no-store" } }
  );
}

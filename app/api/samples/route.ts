import { NextResponse } from "next/server";
import { readSamples } from "@/lib/sample-store";
import { normalizePackCovers } from "@/lib/pack-cover";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // 统一包封面：历史数据里同一包内可能混有回退图，展示前对齐成同一张封面
    return NextResponse.json({ ok: true, samples: normalizePackCovers(await readSamples()) });
  } catch {
    // 读取失败时不要返回 200 空目录：客户端会据此误判所有采样都已删除并清理收藏
    return NextResponse.json({ ok: false, samples: [] }, { status: 500 });
  }
}

import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { samples } from "@/lib/data";
import { resolveMembership } from "@/lib/membership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AUDIO_DIR = path.join(process.cwd(), "private", "audio");

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const sample = samples.find((item) => item.id === id);
  if (!sample) {
    return NextResponse.json({ error: "采样不存在" }, { status: 404 });
  }

  if (!sample.free) {
    const membership = await resolveMembership();
    if (!membership) {
      return NextResponse.json({ error: "需要订阅会员后才能下载" }, { status: 403 });
    }
  }

  const filePath = path.join(AUDIO_DIR, path.basename(sample.audioUrl));
  let data: Buffer;
  try {
    data = await fs.readFile(filePath);
  } catch {
    return NextResponse.json({ error: "音频文件缺失" }, { status: 404 });
  }

  const filename = `${sample.title}.wav`;
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Length": String(data.byteLength),
      "Content-Disposition": `attachment; filename="sample.wav"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

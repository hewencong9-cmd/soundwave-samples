import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> }
) {
  const { file } = await params;
  const name = path.basename(file);
  const ext = path.extname(name).toLowerCase();
  if (!TYPES[ext]) return new NextResponse("Not found", { status: 404 });

  // 生产环境只会打包 public 目录，data/imports 不在产物里，因此按顺序回退
  const candidates = [
    path.join(process.cwd(), "data", "imports", "covers", name),
    path.join(process.cwd(), "public", "assets", "imported", "covers", name),
  ];
  for (const target of candidates) {
    try {
      const data = await fs.readFile(target);
      return new NextResponse(new Uint8Array(data), {
        headers: {
          "Content-Type": TYPES[ext],
          "Cache-Control": "public, max-age=3600",
        },
      });
    } catch {
      // 继续尝试下一个来源
    }
  }
  return new NextResponse("Not found", { status: 404 });
}

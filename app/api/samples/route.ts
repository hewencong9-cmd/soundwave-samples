import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STORE_FILE = path.join(process.cwd(), "data", "imported-samples.json");

export async function GET() {
  try {
    const raw = await fs.readFile(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return NextResponse.json({ samples: Array.isArray(parsed) ? parsed : [] });
  } catch {
    return NextResponse.json({ samples: [] });
  }
}

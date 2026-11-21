import { NextResponse } from "next/server";
import { resolveMembership } from "@/lib/membership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const active = await resolveMembership();
  return NextResponse.json(
    {
      member: Boolean(active),
      expiresAt: active?.expiresAt ?? null,
      planId: active?.planId ?? null,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

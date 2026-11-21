import { NextResponse } from "next/server";
import { ADMIN_COOKIE, createAdminCookie, isAdminRequest, verifyAdminToken } from "@/lib/admin";

export async function GET() {
  return NextResponse.json({ admin: await isAdminRequest() });
}

export async function POST(request: Request) {
  let token = "";
  try {
    token = String((await request.json())?.token ?? "");
  } catch {
    token = "";
  }

  if (!(await verifyAdminToken(token))) {
    return NextResponse.json({ admin: false, error: "当前账号不是管理员" }, { status: 401 });
  }

  const response = NextResponse.json({ admin: true });
  response.cookies.set(ADMIN_COOKIE, createAdminCookie(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 180,
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ admin: false });
  response.cookies.set(ADMIN_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return response;
}

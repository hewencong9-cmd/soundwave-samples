import { NextRequest, NextResponse } from "next/server";
import { getPlan } from "@/lib/plans";
import { REMARK_PREFIX } from "@/lib/membership";
import { ensureSid } from "@/lib/session";
import { ACCOUNT_COOKIE, readAccountMarker } from "@/lib/account";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 统一的订阅入口：签发站内身份，并把身份写进爱发电订单的留言（remark）。
 * 留言里同时带浏览器身份（sw-<sid>）和账号交易密钥（k-<随机串>），
 * 前者用于本机解锁，后者用于换设备后按账号找回会员。
 */
export async function GET(request: NextRequest) {
  const plan = getPlan(request.nextUrl.searchParams.get("plan"));
  const sid = await ensureSid();
  const accountMarker = readAccountMarker(request.cookies.get(ACCOUNT_COOKIE)?.value);

  const markers = [`${REMARK_PREFIX}${sid}`];
  if (accountMarker) markers.push(accountMarker);

  const target = new URL("https://ifdian.net/order/create");
  target.searchParams.set("plan_id", plan.afdianPlanId);
  target.searchParams.set("product_type", "0");
  target.searchParams.set("month", "1");
  target.searchParams.set("remark", markers.join(" "));
  target.searchParams.set("custom_order_id", `${REMARK_PREFIX}${sid}`);

  return NextResponse.redirect(target, 302);
}

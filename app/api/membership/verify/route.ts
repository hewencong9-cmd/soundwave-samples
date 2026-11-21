import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { queryOrderByNo } from "@/lib/afdian-api";
import { isAfdianPlanId } from "@/lib/plans";
import { MEMBER_COOKIE, cookieMaxAge, signClaims } from "@/lib/membership-cookie";
import { ensureSid } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function addMonths(base: Date, months: number): Date {
  const next = new Date(base);
  next.setMonth(next.getMonth() + months);
  return next;
}

function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status });
}

export async function POST(request: NextRequest) {
  let orderNo = "";
  try {
    const body = (await request.json()) as { orderNo?: string };
    orderNo = String(body?.orderNo ?? "").trim();
  } catch {
    return fail("请求格式不正确");
  }

  if (!/^\d{8,40}$/.test(orderNo)) {
    return fail("请填写正确的爱发电订单号");
  }

  const sid = await ensureSid();

  let order;
  try {
    order = await queryOrderByNo(orderNo);
  } catch (error) {
    console.error("[membership-verify] 查询订单失败", error);
    return fail("暂时无法连接爱发电，请稍后重试", 503);
  }

  if (!order) return fail("没有查到这笔订单，请确认订单号是否正确", 404);
  if (Number(order.status) !== 2) return fail("这笔订单还没有支付成功");
  if (!order.plan_id || !isAfdianPlanId(order.plan_id)) {
    return fail("这笔订单不是本站的订阅方案");
  }

  // 订单必须是从本站入口创建的（留言或自定义订单号里带着当前浏览器身份）
  const marker = `sw-${sid}`;
  const boundByRemark = (order.remark ?? "").toLowerCase().includes(marker);
  const boundByCustom = (order.custom_order_id ?? "").toLowerCase().includes(marker);
  if (!boundByRemark && !boundByCustom) {
    return fail("这笔订单不属于当前浏览器，请从站内的订阅入口重新下单", 403);
  }

  const months = Math.min(Math.max(Number(order.month) || 1, 1), 36);
  const base = order.create_time ? new Date(order.create_time * 1000) : new Date();
  const expiresAt = addMonths(base, months).toISOString();

  const token = signClaims({ sid, planId: order.plan_id, orderNo, expiresAt });
  const store = await cookies();
  store.set(MEMBER_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: cookieMaxAge(expiresAt),
  });

  return NextResponse.json({ ok: true, member: true, expiresAt, planId: order.plan_id });
}

import { NextRequest, NextResponse } from "next/server";
import { isAfdianPlanId } from "@/lib/plans";
import { applyPaidOrder, extractSidFromRemark } from "@/lib/membership";
import { isStorageConfigError } from "@/lib/cloudbase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface AfdianOrder {
  out_trade_no?: string;
  plan_id?: string;
  month?: number;
  status?: number;
  remark?: string;
  custom_order_id?: string;
}

const OK = () => NextResponse.json({ ec: 200, em: "" });

/**
 * 爱发电订单回调。
 * 配置方式：开发者后台填写 https://你的域名/api/afdian/webhook?key=<AFDIAN_WEBHOOK_KEY>
 * 爱发电只检查返回 JSON 里的 ec 是否为 200。
 */
export async function POST(request: NextRequest) {
  const secret = process.env.AFDIAN_WEBHOOK_KEY || process.env.APP_AFDIAN_HOOK;
  if (!secret) {
    return NextResponse.json({ ec: 500, em: "missing AFDIAN_WEBHOOK_KEY" }, { status: 500 });
  }
  if (request.nextUrl.searchParams.get("key") !== secret) {
    return NextResponse.json({ ec: 403, em: "forbidden" }, { status: 403 });
  }

  let payload: { ec?: number; data?: { type?: string; order?: AfdianOrder } };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return OK();
  }

  const order = payload?.data?.order;
  if (!order) return OK();

  // status: 2 表示已支付
  if (Number(order.status) !== 2) return OK();
  if (!order.plan_id || !isAfdianPlanId(order.plan_id)) return OK();

  // 留言和自定义订单号都带上站内身份，任一能解析到即可
  const sid = extractSidFromRemark(order.remark) ?? extractSidFromRemark(order.custom_order_id);
  if (!sid) return OK();

  const orderNo = String(order.out_trade_no ?? "").trim();
  if (!orderNo) return OK();

  try {
    await applyPaidOrder({
      sid,
      planId: order.plan_id,
      orderNo,
      months: Number(order.month) || 1,
    });
  } catch (error) {
    console.error("[afdian-webhook] 保存会员状态失败", error);
    return NextResponse.json(
      { ec: 500, em: isStorageConfigError(error) ? error.message : "storage error" },
      { status: 500 }
    );
  }

  return OK();
}

export async function GET() {
  return NextResponse.json({ ec: 200, em: "webhook ready" });
}

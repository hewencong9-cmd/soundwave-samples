import { createHash } from "node:crypto";

const ENDPOINT = "https://ifdian.net/api/open/query-order";

export interface AfdianOrder {
  out_trade_no?: string;
  custom_order_id?: string;
  plan_id?: string;
  month?: number;
  total_amount?: string;
  show_amount?: string;
  status?: number;
  remark?: string;
  create_time?: number;
}

interface QueryResponse {
  ec?: number;
  em?: string;
  data?: { list?: AfdianOrder[]; total_page?: number };
}

interface OrderPage {
  list: AfdianOrder[];
  totalPage: number;
}

/** 调用爱发电订单查询，签名规则：md5(token + "params" + params + "ts" + ts + "user_id" + user_id) */
async function queryOrders(paramsObject: Record<string, unknown>): Promise<OrderPage> {
  const userId = process.env.AFDIAN_USER_ID;
  const token = process.env.AFDIAN_API_TOKEN || process.env.APP_AFDIAN_API;
  if (!userId || !token) {
    throw new Error("未配置 AFDIAN_USER_ID 或 AFDIAN_API_TOKEN");
  }

  const params = JSON.stringify(paramsObject);
  const ts = Math.floor(Date.now() / 1000);
  const sign = createHash("md5")
    .update(`${token}params${params}ts${ts}user_id${userId}`)
    .digest("hex");

  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId, params, ts, sign }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`爱发电接口异常：${response.status}`);

  const payload = (await response.json()) as QueryResponse;
  if (payload.ec !== 200) return { list: [], totalPage: 0 };
  return {
    list: payload.data?.list ?? [],
    totalPage: Number(payload.data?.total_page) || 1,
  };
}

/** 按订单号查询爱发电订单 */
export async function queryOrderByNo(orderNo: string): Promise<AfdianOrder | null> {
  const result = await queryOrders({ out_trade_no: orderNo });
  return result.list[0] ?? null;
}

/**
 * 翻页扫描最近的订单，找出留言或自定义订单号里带着指定标记的订单。
 * 不需要任何额外的存储服务：付款后网站主动来爱发电核对。
 */
export async function queryOrdersByMarker(marker: string, maxPages = 5): Promise<AfdianOrder[]> {
  const needle = marker.toLowerCase();
  const matched: AfdianOrder[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    const { list, totalPage } = await queryOrders({ page });
    for (const order of list) {
      const remark = (order.remark ?? "").toLowerCase();
      const custom = (order.custom_order_id ?? "").toLowerCase();
      if (remark.includes(needle) || custom.includes(needle)) matched.push(order);
    }
    if (page >= totalPage || list.length === 0) break;
  }

  return matched;
}

/** 按浏览器身份找订单 */
export function queryOrdersBySid(sid: string, maxPages = 5): Promise<AfdianOrder[]> {
  return queryOrdersByMarker(`sw-${sid}`, maxPages);
}

/** 按站内账号标记找订单（跨设备可用） */
export function queryOrdersByAccount(marker: string, maxPages = 5): Promise<AfdianOrder[]> {
  return queryOrdersByMarker(marker, maxPages);
}

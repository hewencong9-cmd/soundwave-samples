import { cookies } from "next/headers";
import { getPlanByAfdianId, isAfdianPlanId } from "@/lib/plans";
import { MEMBER_COOKIE, verifyClaims } from "@/lib/membership-cookie";
import { SID_COOKIE } from "@/lib/session";
import { queryOrdersByMarker } from "@/lib/afdian-api";
import { ACCOUNT_COOKIE, readAccountMarker } from "@/lib/account";
import { applyOrder, readMembership, type MembershipRecord } from "@/lib/membership-store";

export const REMARK_PREFIX = "sw-";
const REMARK_PATTERN = /sw-([a-f0-9]{32})/i;

export function extractSidFromRemark(remark: string | undefined | null): string | null {
  if (!remark) return null;
  const match = remark.match(REMARK_PATTERN);
  return match ? match[1].toLowerCase() : null;
}

export function planName(planId: string): string | null {
  return getPlanByAfdianId(planId)?.name ?? null;
}

function addMonths(base: Date, months: number): Date {
  const next = new Date(base);
  next.setMonth(next.getMonth() + months);
  return next;
}

export interface ActiveMembership {
  planId: string;
  expiresAt: string;
}

export async function getActiveMembership(sid: string): Promise<ActiveMembership | null> {
  const record = await readMembership(sid);
  if (!record) return null;
  if (new Date(record.expiresAt).getTime() <= Date.now()) return null;
  return { planId: record.planId, expiresAt: record.expiresAt };
}

const afdianCache = new Map<string, { at: number; value: ActiveMembership | null }>();
const HIT_TTL = 5 * 60_000;
const MISS_TTL = 20_000;

/**
 * 直接问爱发电：扫描最近的订单，找到留言里带指定标记的已支付订单。
 * 不需要任何外部存储，付款后回到本站即可自动解锁。
 */
export async function getMembershipByMarker(marker: string): Promise<ActiveMembership | null> {
  const cacheKey = marker.toLowerCase();
  const cached = afdianCache.get(cacheKey);
  if (cached) {
    const ttl = cached.value ? HIT_TTL : MISS_TTL;
    if (Date.now() - cached.at < ttl) return cached.value;
  }

  let result: ActiveMembership | null = null;
  try {
    const orders = await queryOrdersByMarker(marker);
    for (const order of orders) {
      if (Number(order.status) !== 2) continue;
      if (!order.plan_id || !isAfdianPlanId(order.plan_id)) continue;
      const months = Math.min(Math.max(Number(order.month) || 1, 1), 36);
      const base = order.create_time ? new Date(order.create_time * 1000) : new Date();
      const expiresAt = addMonths(base, months).toISOString();
      if (!result || Date.parse(expiresAt) > Date.parse(result.expiresAt)) {
        result = { planId: order.plan_id, expiresAt };
      }
    }
  } catch (error) {
    console.error("[membership] 查询爱发电订单失败", error);
    return cached?.value ?? null;
  }

  if (afdianCache.size > 1000) afdianCache.clear();
  afdianCache.set(cacheKey, { at: Date.now(), value: result });
  return result;
}

/** 按浏览器身份找会员 */
export function getMembershipFromOrders(sid: string): Promise<ActiveMembership | null> {
  return getMembershipByMarker(`${REMARK_PREFIX}${sid}`);
}

/** 解析当前请求的会员身份：浏览器身份 + 登录账号标记，取最晚到期时间 */
export async function resolveMembership(): Promise<ActiveMembership | null> {
  const store = await cookies();
  const sid = store.get(SID_COOKIE)?.value;
  const accountMarker = readAccountMarker(store.get(ACCOUNT_COOKIE)?.value);
  if (!sid && !accountMarker) return null;

  const candidates: ActiveMembership[] = [];

  if (sid) {
    const claims = verifyClaims(store.get(MEMBER_COOKIE)?.value, sid);
    if (claims) candidates.push(claims);

    // 存储配置缺失时直接抛错，由接口返回明确的 503，避免静默当成非会员
    const stored = await getActiveMembership(sid);
    if (stored) candidates.push(stored);
  }

  const markers: string[] = [];
  if (sid) markers.push(`${REMARK_PREFIX}${sid}`);
  if (accountMarker) markers.push(accountMarker);

  for (const marker of markers) {
    try {
      const found = await getMembershipByMarker(marker);
      if (found) candidates.push(found);
    } catch {
      // 爱发电接口异常时保留已有身份
    }
  }

  if (candidates.length === 0) return null;
  return candidates.reduce((best, item) =>
    Date.parse(item.expiresAt) > Date.parse(best.expiresAt) ? item : best
  );
}

export interface ApplyOrderInput {
  sid: string;
  planId: string;
  orderNo: string;
  months: number;
}

/** 订单入账：同一订单只处理一次，续费时在原到期时间上顺延 */
export async function applyPaidOrder(input: ApplyOrderInput): Promise<MembershipRecord | null> {
  return applyOrder(input);
}

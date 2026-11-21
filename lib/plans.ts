export type PlanId = "member";
export type BillingCycle = "monthly" | "yearly";

export interface Plan {
  id: PlanId;
  name: string;
  price: number;
  tagline: string;
  features: string[];
  highlighted: boolean;
  /** 爱发电订阅方案 ID，用于拼下单链接 */
  afdianPlanId: string;
}

/**
 * 历史上架过的方案 ID。
 * 现在只保留一档会员，这些旧 ID 仍然有效，老订单继续被识别为会员。
 */
const LEGACY_AFDIAN_PLAN_IDS = [
  "12ae60cae36511f1ad1352540025c377",
  "2a77ffa4e36511f19c8252540025c377",
];

export const plans: Plan[] = [
  {
    id: "member",
    name: "会员",
    price: 29.9,
    tagline: "解锁全部会员采样，按月订阅随时取消",
    features: ["会员采样无限下载", "全部采样包，含后续新增", "免版税商用授权", "电脑端 + 手机端"],
    highlighted: true,
    afdianPlanId: "fb71c1d6e36411f1857052540025c377",
  },
];

export const AFDIAN_PLAN_IDS = [...plans.map((plan) => plan.afdianPlanId), ...LEGACY_AFDIAN_PLAN_IDS];

export function isAfdianPlanId(planId: string): boolean {
  return AFDIAN_PLAN_IDS.includes(planId);
}

export function getPlan(id: string | null | undefined): Plan {
  return plans.find((plan) => plan.id === id) ?? plans[0];
}

/** 按爱发电方案 ID 找到本站方案（历史方案 ID 同样指向当前会员方案） */
export function getPlanByAfdianId(afdianPlanId: string | null | undefined): Plan | null {
  if (!afdianPlanId) return null;
  return AFDIAN_PLAN_IDS.includes(afdianPlanId) ? plans[0] : null;
}

export function priceFor(plan: Plan, cycle: BillingCycle): number {
  const price = cycle === "yearly" ? plan.price * 0.8 : plan.price;
  return Math.round(price * 10) / 10;
}

export function totalFor(plan: Plan, cycle: BillingCycle): number {
  if (cycle === "monthly") return plan.price;
  return Math.round(priceFor(plan, cycle) * 12 * 10) / 10;
}

export function formatCNY(value: number): string {
  return Number.isInteger(value) ? `¥${value}` : `¥${value.toFixed(1)}`;
}

export function cycleLabel(cycle: BillingCycle): string {
  return cycle === "yearly" ? "按年" : "按月";
}

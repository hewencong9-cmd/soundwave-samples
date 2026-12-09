/**
 * 会员下载额度：每月 45 次，未用完可滚存，累计上限 90 次。
 * 额度按「条」计算：单条采样 1 次；整包按包内新增条数 × 0.7 四舍五入。
 */
export const MONTHLY_GRANT = 45;
export const QUOTA_CAP = 90;
export const PACK_RATIO = 0.7;

/** 北京时间固定 UTC+8，不随服务器时区变化 */
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface MonthInfo {
  /** 形如 2026-12，用于判断是否跨月 */
  key: string;
  /** 下个月 1 日 00:00（北京时间）的 ISO 字符串 */
  nextResetAt: string;
  /** 形如「1 月 1 日」，用于额度用尽提示 */
  nextResetLabel: string;
}

export function resolveMonth(now: Date = new Date()): MonthInfo {
  const shanghai = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const year = shanghai.getUTCFullYear();
  const month = shanghai.getUTCMonth() + 1;
  const key = `${year}-${String(month).padStart(2, "0")}`;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextResetAt = new Date(
    Date.UTC(nextYear, nextMonth - 1, 1, 0, 0, 0, 0) - SHANGHAI_OFFSET_MS
  ).toISOString();

  return {
    key,
    nextResetAt,
    nextResetLabel: `${nextMonth} 月 1 日`,
  };
}

/** 整包扣除次数：按新增条数 × 0.7 四舍五入（46 条 → 32 次） */
export function packCost(newCount: number): number {
  // 用整数运算避免 45 × 0.7 变成 31.499999… 导致四舍五入偏差
  return Math.round((Math.max(0, newCount) * 7) / 10);
}

/** 北京时间日期键（YYYY-MM-DD），用于同包同日 MIDI 下载去重 */
export function resolveDayKey(now: Date = new Date()): string {
  const shanghai = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  return `${shanghai.getUTCFullYear()}-${String(shanghai.getUTCMonth() + 1).padStart(2, "0")}-${String(
    shanghai.getUTCDate()
  ).padStart(2, "0")}`;
}

export interface QuotaSnapshot {
  /** 当前是否有生效中的会员 */
  member: boolean;
  /** 本月剩余可下载次数（含滚存） */
  balance: number;
  /** 本月已下载条数 */
  usedThisMonth: number;
  /** 已永久拥有的采样 id */
  downloaded: string[];
  monthlyGrant: number;
  cap: number;
  monthKey: string;
  nextResetAt: string;
  nextResetLabel: string;
}

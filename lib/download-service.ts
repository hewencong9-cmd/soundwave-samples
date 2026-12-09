import { cookies } from "next/headers";
import type { Sample } from "@/lib/data";
import { ACCOUNT_COOKIE, readAccountMarker } from "@/lib/account";
import { SID_COOKIE, ensureSid, isValidSid } from "@/lib/session";
import { resolveMembership } from "@/lib/membership";
import { buildDownloadUrl, DOWNLOAD_TOKEN_TTL_MS } from "@/lib/download-token";
import { consumeDownloadRate, deductQuota, readQuotaView, type QuotaRecordView } from "@/lib/quota-store";
import { assertStorageReady } from "@/lib/cloudbase/server";
import { findPackSamples, findSampleById } from "@/lib/download-catalog";
import { MONTHLY_GRANT, QUOTA_CAP, resolveDayKey, resolveMonth, type QuotaSnapshot } from "@/lib/quota";

const RATE_LIMIT = 30;

/** 额度归属：登录账号优先（跨设备一致），其次是浏览器匿名身份 */
export async function resolveOwner(options?: { create?: boolean }): Promise<string | null> {
  const store = await cookies();
  const marker = readAccountMarker(store.get(ACCOUNT_COOKIE)?.value);
  if (marker) return marker;

  const sid = store.get(SID_COOKIE)?.value;
  if (isValidSid(sid)) return sid;

  if (options?.create === false) return null;
  return ensureSid();
}

export function snapshotFromView(member: boolean, view: QuotaRecordView): QuotaSnapshot {
  const month = resolveMonth();
  return {
    member,
    balance: view.balance,
    usedThisMonth: view.usedThisMonth,
    downloaded: view.downloaded,
    monthlyGrant: MONTHLY_GRANT,
    cap: QUOTA_CAP,
    monthKey: month.key,
    nextResetAt: month.nextResetAt,
    nextResetLabel: month.nextResetLabel,
  };
}

export async function getQuotaSnapshot(): Promise<QuotaSnapshot | null> {
  // 即使当前请求还没有身份，也先校验存储配置，配置缺失时明确失败而不是返回空额度
  assertStorageReady();
  const owner = await resolveOwner({ create: false });
  const member = Boolean(await resolveMembership());
  if (!owner) return snapshotFromView(member, { balance: 0, usedThisMonth: 0, downloaded: [], monthKey: "" });
  const view = await readQuotaView(owner, member);
  return snapshotFromView(member, view);
}

export type AuthorizeInput =
  | { kind: "sample"; id: string }
  | { kind: "pack"; pack: string }
  | { kind: "midi"; pack: string };

export type AuthorizeResult =
  | { ok: true; url: string; cost: number; snapshot: QuotaSnapshot }
  | { ok: false; status: number; error: string; message: string; cost?: number; snapshot?: QuotaSnapshot };

function isFree(sample: Sample): boolean {
  return Boolean(sample.free || sample.uploaded);
}

/**
 * 校验会员、扣减额度并签发 5 分钟有效的下载链接。
 * 整个过程在服务端完成，额度扣减由存储层原子执行。
 */
export async function authorizeDownload(input: AuthorizeInput): Promise<AuthorizeResult> {
  const owner = await resolveOwner();
  if (!owner) {
    return { ok: false, status: 401, error: "unauthenticated", message: "请刷新页面后重试" };
  }

  let samples: Sample[];
  let wantsMidi = false;
  if (input.kind === "sample") {
    const sample = await findSampleById(input.id);
    if (!sample) return { ok: false, status: 404, error: "not_found", message: "采样不存在" };
    samples = [sample];
  } else if (input.kind === "midi") {
    samples = await findPackSamples(input.pack);
    if (!samples.some((sample) => Boolean(sample.packMidiUrl))) {
      return { ok: false, status: 404, error: "not_found", message: "该采样包没有 MIDI 包" };
    }
    wantsMidi = true;
  } else {
    samples = await findPackSamples(input.pack);
    if (samples.length === 0) return { ok: false, status: 404, error: "not_found", message: "采样包不存在" };
  }

  const allowed = await consumeDownloadRate(owner, RATE_LIMIT);
  if (!allowed) {
    return { ok: false, status: 429, error: "rate_limited", message: "下载太频繁，请稍后再试" };
  }

  const member = Boolean(await resolveMembership());
  // MIDI 包每次扣 1 次；同包同一天重复下载用日期 id 去重，不重复扣费
  const chargeableIds =
    wantsMidi && input.kind === "midi"
      ? [`midi:${input.pack}:${resolveDayKey()}`]
      : samples.filter((sample) => !isFree(sample)).map((sample) => sample.id);

  // 先签好链接再扣额度：签名失败时不会产生扣费
  const url = buildDownloadUrl({
    o: owner,
    e: Date.now() + DOWNLOAD_TOKEN_TTL_MS,
    k: input.kind,
    ...(input.kind === "sample" ? { id: input.id } : { p: input.pack }),
  });

  let cost = 0;
  let snapshot: QuotaSnapshot;

  if (chargeableIds.length === 0) {
    const view = await readQuotaView(owner, member);
    snapshot = snapshotFromView(member, view);
  } else {
    const result = await deductQuota({ owner, ids: chargeableIds, kind: input.kind, member });
    snapshot = snapshotFromView(member, result.view);
    if (!result.ok) {
      if (result.reason === "not_member") {
        return {
          ok: false,
          status: 403,
          error: "not_member",
          message:
            input.kind === "pack"
              ? "订阅会员后即可下载整包"
              : input.kind === "midi"
                ? "订阅会员后即可下载 MIDI 包"
                : "订阅会员后即可下载这段采样",
          snapshot,
        };
      }
      return {
        ok: false,
        status: 402,
        error: "insufficient",
        message: `本月额度已用完，${resolveMonth().nextResetLabel}恢复 ${MONTHLY_GRANT} 次`,
        cost: result.cost,
        snapshot,
      };
    }
    cost = result.cost;
  }

  return { ok: true, url, cost, snapshot };
}

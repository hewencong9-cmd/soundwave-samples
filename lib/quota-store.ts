import { promises as fs } from "node:fs";
import path from "node:path";
import { MONTHLY_GRANT, QUOTA_CAP, packCost, resolveMonth } from "@/lib/quota";
import {
  QUOTA_COLLECTION,
  TRANSACTION_RETRIES,
  ensureStorageCollections,
  getServerDatabase,
  readOptionalDocument,
  resolveStorageMode,
  type DbDocumentRef,
} from "@/lib/cloudbase/server";

/**
 * 会员下载额度的服务端存储。
 *
 * - 线上：CloudBase 云数据库集合 sw_quota，文档 ID = owner。
 *   每次扣减都在数据库事务里「读取 → 校验 → 写入」，并发写冲突由事务重试解决，
 *   因此两个并发下载不会读到同一份余额。
 * - 本地：仅当显式设置 SOUNDWAVE_STORAGE=file 时使用 .data/quotas.json，
 *   进程内串行锁保证读改写原子。
 */

const DATA_DIR = path.join(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "quotas.json");

interface QuotaRecord {
  owner: string;
  balance: number;
  usedThisMonth: number;
  monthKey: string;
  grantedMonth: string;
  downloaded: string[];
  updatedAt: string;
}

interface FileShape {
  records: Record<string, QuotaRecord>;
}

export interface QuotaRecordView {
  balance: number;
  usedThisMonth: number;
  downloaded: string[];
  monthKey: string;
}

export type QuotaDeductResult =
  | { ok: true; cost: number; newCount: number; view: QuotaRecordView }
  | { ok: false; reason: "not_member" | "insufficient"; cost: number; view: QuotaRecordView };

export interface DeductInput {
  owner: string;
  /** 本次要获取的采样 id；重复 id 不会重复扣减 */
  ids: string[];
  kind: "sample" | "pack" | "midi";
  member: boolean;
  now?: Date;
}

function defaultRecord(owner: string, updatedAt: string): QuotaRecord {
  return {
    owner,
    balance: 0,
    usedThisMonth: 0,
    monthKey: "",
    grantedMonth: "",
    downloaded: [],
    updatedAt,
  };
}

function nonNegative(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function normalizeRecord(doc: Record<string, unknown>, owner: string): QuotaRecord {
  return {
    owner: typeof doc.owner === "string" && doc.owner ? doc.owner : owner,
    balance: nonNegative(doc.balance),
    usedThisMonth: nonNegative(doc.usedThisMonth),
    monthKey: typeof doc.monthKey === "string" ? doc.monthKey : "",
    grantedMonth: typeof doc.grantedMonth === "string" ? doc.grantedMonth : "",
    downloaded: stringList(doc.downloaded),
    updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : new Date(0).toISOString(),
  };
}

function toView(record: QuotaRecord): QuotaRecordView {
  return {
    balance: record.balance,
    usedThisMonth: record.usedThisMonth,
    downloaded: [...record.downloaded],
    monthKey: record.monthKey,
  };
}

/** 纯函数：根据当前记录和本次请求计算新状态，便于文件 / 数据库两种实现共用 */
function planMutation(
  current: QuotaRecord | null,
  input: DeductInput,
  monthKey: string,
  now: Date
): { result: QuotaDeductResult; record: QuotaRecord | null } {
  const base: QuotaRecord = current
    ? {
        owner: current.owner,
        balance: nonNegative(current.balance),
        usedThisMonth: nonNegative(current.usedThisMonth),
        monthKey: current.monthKey,
        grantedMonth: current.grantedMonth,
        downloaded: [...current.downloaded],
        updatedAt: current.updatedAt,
      }
    : defaultRecord(input.owner, now.toISOString());

  const monthChanged = base.monthKey !== monthKey;
  if (monthChanged) {
    base.monthKey = monthKey;
    base.usedThisMonth = 0;
  }

  const granted = input.member && base.grantedMonth !== monthKey;
  if (granted) {
    base.balance = Math.min(QUOTA_CAP, base.balance + MONTHLY_GRANT);
    base.grantedMonth = monthKey;
  }

  const requested = Array.from(new Set(input.ids.filter((id) => typeof id === "string" && id.length > 0)));
  const owned = new Set(base.downloaded);
  const newIds = requested.filter((id) => !owned.has(id));
  const newCount = newIds.length;
  const cost = input.kind === "pack" ? packCost(newCount) : newCount;
  const viewAfterPeriod = toView(base);

  if (newCount > 0 && !input.member) {
    return { result: { ok: false, reason: "not_member", cost, view: viewAfterPeriod }, record: null };
  }
  if (cost > base.balance) {
    return { result: { ok: false, reason: "insufficient", cost, view: viewAfterPeriod }, record: null };
  }

  base.balance -= cost;
  base.usedThisMonth += newCount;
  for (const id of newIds) base.downloaded.push(id);
  base.updatedAt = now.toISOString();

  const changed = monthChanged || granted || newCount > 0;
  return {
    result: { ok: true, cost, newCount, view: toView(base) },
    record: changed ? base : null,
  };
}

async function readFileStore(): Promise<FileShape> {
  try {
    const raw = await fs.readFile(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<FileShape>;
    return { records: parsed.records ?? {} };
  } catch {
    return { records: {} };
  }
}

async function writeFileStore(data: FileShape): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
}

let fileQueue: Promise<unknown> = Promise.resolve();

function withFileLock<T>(task: () => Promise<T>): Promise<T> {
  const run = fileQueue.then(task, task);
  fileQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function deductFromFile(input: DeductInput, monthKey: string, now: Date): Promise<QuotaDeductResult> {
  return withFileLock(async () => {
    const store = await readFileStore();
    const current = store.records[input.owner] ?? null;
    const plan = planMutation(current, input, monthKey, now);
    if (plan.record) {
      store.records[input.owner] = plan.record;
      await writeFileStore(store);
    }
    return plan.result;
  });
}

function storedFields(record: QuotaRecord): Record<string, unknown> {
  return {
    owner: record.owner,
    balance: record.balance,
    usedThisMonth: record.usedThisMonth,
    monthKey: record.monthKey,
    grantedMonth: record.grantedMonth,
    downloaded: record.downloaded,
    updatedAt: record.updatedAt,
  };
}

async function deductFromCloudbase(input: DeductInput, monthKey: string, now: Date): Promise<QuotaDeductResult> {
  const db = await getServerDatabase();
  await ensureStorageCollections(db);

  return db.runTransaction(async (transaction) => {
    const ref: DbDocumentRef = transaction.collection(QUOTA_COLLECTION).doc(input.owner);
    const existing = await readOptionalDocument(ref);
    const current = existing ? normalizeRecord(existing, input.owner) : null;
    const plan = planMutation(current, input, monthKey, now);

    if (plan.record) {
      const fields = storedFields(plan.record);
      if (existing) {
        await ref.update(fields);
      } else {
        await ref.create(fields);
      }
    }

    return plan.result;
  }, TRANSACTION_RETRIES);
}

/** 成功时扣除额度；失败时给出原因与当前快照。整个过程在存储层原子完成。 */
export async function deductQuota(input: DeductInput): Promise<QuotaDeductResult> {
  const mode = resolveStorageMode();
  const now = input.now ?? new Date();
  const month = resolveMonth(now);

  if (mode === "file") {
    return deductFromFile(input, month.key, now);
  }
  return deductFromCloudbase(input, month.key, now);
}

/** 读取额度并顺带完成跨月发放，确保页面看到的是最新可用额度 */
export async function readQuotaView(owner: string, member: boolean, now: Date = new Date()): Promise<QuotaRecordView> {
  const result = await deductQuota({ owner, ids: [], kind: "sample", member, now });
  return result.view;
}

const rateBuckets = new Map<string, number>();

/**
 * 同一账号每分钟最多 30 次下载请求；整包算一次请求。
 * 限流是单实例内存计数，不属于额度扣减，额度本身已持久化到数据库。
 */
export async function consumeDownloadRate(owner: string, limit = 30, windowSec = 60): Promise<boolean> {
  const bucket = Math.floor(Date.now() / 1000 / windowSec);
  const key = `sw:rate:${owner}:${bucket}`;
  if (rateBuckets.size > 5000) rateBuckets.clear();
  const count = (rateBuckets.get(key) ?? 0) + 1;
  rateBuckets.set(key, count);
  return count <= limit;
}

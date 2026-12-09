import { promises as fs } from "node:fs";
import path from "node:path";
import {
  MEMBERSHIP_COLLECTION,
  ORDER_COLLECTION,
  TRANSACTION_RETRIES,
  ensureStorageCollections,
  getServerDatabase,
  readOptionalDocument,
  resolveStorageMode,
  type DbDocumentRef,
} from "@/lib/cloudbase/server";

/**
 * 会员状态与订单去重的服务端存储。
 *
 * - 线上：CloudBase 云数据库
 *   - sw_members：文档 ID = sid，保存会员到期时间
 *   - sw_orders：文档 ID = 订单号，利用唯一主键做幂等去重
 *   入账与去重在同一事务内完成，重复回调不会重复延长会员。
 * - 本地：仅当显式设置 SOUNDWAVE_STORAGE=file 时使用 .data/memberships.json。
 */

export interface MembershipRecord {
  sid: string;
  planId: string;
  orderNo: string;
  months: number;
  expiresAt: string;
  updatedAt: string;
}

export interface ApplyOrderInput {
  sid: string;
  planId: string;
  orderNo: string;
  months: number;
}

const DATA_DIR = path.join(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "memberships.json");

interface FileShape {
  members: Record<string, MembershipRecord>;
  orders: Record<string, number>;
}

function normalizeRecord(doc: Record<string, unknown>, sid: string): MembershipRecord {
  return {
    sid: typeof doc.sid === "string" && doc.sid ? doc.sid : sid,
    planId: typeof doc.planId === "string" ? doc.planId : "",
    orderNo: typeof doc.orderNo === "string" ? doc.orderNo : "",
    months: Math.max(1, Math.min(36, Number(doc.months) || 1)),
    expiresAt: typeof doc.expiresAt === "string" ? doc.expiresAt : new Date(0).toISOString(),
    updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : new Date(0).toISOString(),
  };
}

function addMonths(base: Date, months: number): Date {
  const next = new Date(base);
  next.setMonth(next.getMonth() + months);
  return next;
}

/** 续费时在原到期时间上顺延；已过期则从现在开始 */
function buildRecord(current: MembershipRecord | null, input: ApplyOrderInput, now: Date): MembershipRecord {
  const months = Math.min(Math.max(Math.floor(input.months) || 1, 1), 36);
  const currentExpires = current ? Date.parse(current.expiresAt) : Number.NaN;
  const base = Number.isFinite(currentExpires) && currentExpires > now.getTime() ? new Date(currentExpires) : now;
  return {
    sid: input.sid,
    planId: input.planId,
    orderNo: input.orderNo,
    months,
    expiresAt: addMonths(base, months).toISOString(),
    updatedAt: now.toISOString(),
  };
}

function storedFields(record: MembershipRecord): Record<string, unknown> {
  return {
    sid: record.sid,
    planId: record.planId,
    orderNo: record.orderNo,
    months: record.months,
    expiresAt: record.expiresAt,
    updatedAt: record.updatedAt,
  };
}

async function readFileStore(): Promise<FileShape> {
  try {
    const raw = await fs.readFile(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<FileShape>;
    return { members: parsed.members ?? {}, orders: parsed.orders ?? {} };
  } catch {
    return { members: {}, orders: {} };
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

export async function readMembership(sid: string): Promise<MembershipRecord | null> {
  const mode = resolveStorageMode();
  if (mode === "file") {
    const store = await readFileStore();
    return store.members[sid] ?? null;
  }

  const db = await getServerDatabase();
  await ensureStorageCollections(db);
  const ref: DbDocumentRef = db.collection(MEMBERSHIP_COLLECTION).doc(sid);
  const doc = await readOptionalDocument(ref);
  return doc ? normalizeRecord(doc, sid) : null;
}

/**
 * 订单入账：claim 订单号与延长会员在同一事务里完成。
 * 返回 null 表示这笔订单已经处理过（重复回调），不会重复延长会员。
 */
export async function applyOrder(input: ApplyOrderInput): Promise<MembershipRecord | null> {
  const mode = resolveStorageMode();
  const now = new Date();

  if (mode === "file") {
    return withFileLock(async () => {
      const store = await readFileStore();
      if (store.orders[input.orderNo]) return null;
      const record = buildRecord(store.members[input.sid] ?? null, input, now);
      store.orders[input.orderNo] = now.getTime();
      store.members[input.sid] = record;
      await writeFileStore(store);
      return record;
    });
  }

  const db = await getServerDatabase();
  await ensureStorageCollections(db);

  return db.runTransaction(async (transaction) => {
    const orderRef = transaction.collection(ORDER_COLLECTION).doc(input.orderNo);
    const claimed = await readOptionalDocument(orderRef);
    if (claimed) return null;

    const memberRef = transaction.collection(MEMBERSHIP_COLLECTION).doc(input.sid);
    const existing = await readOptionalDocument(memberRef);
    const record = buildRecord(existing ? normalizeRecord(existing, input.sid) : null, input, now);

    await orderRef.create({
      orderNo: input.orderNo,
      sid: input.sid,
      planId: input.planId,
      createdAt: now.toISOString(),
    });

    const fields = storedFields(record);
    if (existing) {
      await memberRef.update(fields);
    } else {
      await memberRef.create(fields);
    }

    return record;
  }, TRANSACTION_RETRIES);
}

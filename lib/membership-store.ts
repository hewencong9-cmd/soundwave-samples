import { promises as fs } from "node:fs";
import path from "node:path";

export interface MembershipRecord {
  sid: string;
  planId: string;
  orderNo: string;
  months: number;
  expiresAt: string;
  updatedAt: string;
}

const KV_URL = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/+$/, "");
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const useKv = Boolean(KV_URL && KV_TOKEN);

const MEMBER_KEY = (sid: string) => `sw:member:${sid}`;
const ORDER_KEY = (orderNo: string) => `sw:order:${orderNo}`;

const DATA_DIR = path.join(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "memberships.json");

interface FileShape {
  members: Record<string, MembershipRecord>;
  orders: Record<string, number>;
}

async function kvPipeline(commands: unknown[][]): Promise<unknown[]> {
  const response = await fetch(`${KV_URL}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KV_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`会员存储请求失败：${response.status}`);
  const data = (await response.json()) as unknown;
  return Array.isArray(data) ? data : [data];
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

function requireStorage(): void {
  if (useKv) return;
  if (process.env.VERCEL) {
    throw new Error("线上环境需要配置 KV_REST_API_URL 与 KV_REST_API_TOKEN 才能保存会员状态");
  }
}

export async function readMembership(sid: string): Promise<MembershipRecord | null> {
  requireStorage();
  if (useKv) {
    const [entry] = await kvPipeline([["GET", MEMBER_KEY(sid)]]);
    const value = (entry as { result?: string | null } | undefined)?.result;
    if (!value) return null;
    try {
      return JSON.parse(value) as MembershipRecord;
    } catch {
      return null;
    }
  }
  const store = await readFileStore();
  return store.members[sid] ?? null;
}

export async function saveMembership(record: MembershipRecord): Promise<void> {
  requireStorage();
  const ttl = Math.max(3600, Math.ceil((new Date(record.expiresAt).getTime() - Date.now()) / 1000) + 86400);
  if (useKv) {
    await kvPipeline([["SET", MEMBER_KEY(record.sid), JSON.stringify(record), "EX", ttl]]);
    return;
  }
  const store = await readFileStore();
  store.members[record.sid] = record;
  await writeFileStore(store);
}

/** 同一笔订单只入账一次，返回 true 表示首次处理 */
export async function claimOrder(orderNo: string): Promise<boolean> {
  requireStorage();
  if (useKv) {
    const [entry] = await kvPipeline([["SET", ORDER_KEY(orderNo), "1", "NX", "EX", 60 * 60 * 24 * 30]]);
    return (entry as { result?: string | null } | undefined)?.result === "OK";
  }
  const store = await readFileStore();
  if (store.orders[orderNo]) return false;
  store.orders[orderNo] = Date.now();
  await writeFileStore(store);
  return true;
}

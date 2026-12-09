#!/usr/bin/env node
/**
 * 一次性迁移：把旧的本地文件存储（.data/quotas.json、.data/memberships.json）
 * 写入 CloudBase 云数据库。
 *
 * 用法：
 *   node scripts/migrate-storage.mjs                 # 预演，只统计不写入
 *   node scripts/migrate-storage.mjs --apply         # 写入缺失记录（已存在则跳过）
 *   node scripts/migrate-storage.mjs --apply --overwrite   # 覆盖已存在记录
 *
 * 需要的环境变量（可写在 .env.local）：
 *   CLOUDBASE_ENV_ID（或 NEXT_PUBLIC_CLOUDBASE_ENV）
 *   CLOUDBASE_SECRET_ID
 *   CLOUDBASE_SECRET_KEY
 *
 * 默认不会覆盖线上已有文档，也不会删除任何数据；--overwrite 请谨慎使用。
 */

import { promises as fs } from "node:fs";
import path from "node:path";

const QUOTA_COLLECTION = "sw_quota";
const MEMBERSHIP_COLLECTION = "sw_members";
const ORDER_COLLECTION = "sw_orders";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const overwrite = args.includes("--overwrite");
const sourceArg = args.find((arg) => arg.startsWith("--source="));
const sourceDir = path.resolve(process.cwd(), sourceArg ? sourceArg.slice("--source=".length) : ".data");

function parseEnvFile(content) {
  const result = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

async function loadEnvFiles() {
  for (const name of [".env.local", ".env"]) {
    try {
      const content = await fs.readFile(path.join(process.cwd(), name), "utf8");
      for (const [key, value] of Object.entries(parseEnvFile(content))) {
        if (process.env[key] === undefined) process.env[key] = value;
      }
    } catch {
      // 文件不存在时忽略
    }
  }
}

function envValue(...keys) {
  for (const key of keys) {
    const value = (process.env[key] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function toDocument(result) {
  let data = result;
  if (data && typeof data === "object" && !Array.isArray(data) && "data" in data) data = data.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (Array.isArray(data)) data = data[0];
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  return typeof data._id === "string" && data._id ? data : null;
}

function numberOrZero(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function strings(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item) : [];
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function ensureCollection(db, name) {
  try {
    await db.createCollection(name);
  } catch (error) {
    const message = String(error?.message ?? error).toLowerCase();
    if (!message.includes("exist") && !message.includes("already") && !message.includes("已存在")) {
      console.warn(`[warn] 创建集合 ${name} 失败：${message}`);
    }
  }
}

async function upsertDocument(collection, id, fields, stats, label) {
  const ref = collection.doc(id);
  let existing = null;
  try {
    existing = toDocument(await ref.get());
  } catch (error) {
    const message = String(error?.message ?? error).toLowerCase();
    if (
      !message.includes("not found") &&
      !message.includes("not exist") &&
      !message.includes("不存在") &&
      !message.includes("collection")
    ) {
      throw error;
    }
  }

  if (existing && !overwrite) {
    stats.skipped += 1;
    return;
  }

  await ref.set(fields);
  stats[existing ? "overwritten" : "created"] += 1;
  console.log(`[write] ${label}`);
}

async function main() {
  await loadEnvFiles();

  const env = envValue("CLOUDBASE_ENV_ID", "NEXT_PUBLIC_CLOUDBASE_ENV");
  const secretId = envValue("CLOUDBASE_SECRET_ID", "TENCENTCLOUD_SECRETID");
  const secretKey = envValue("CLOUDBASE_SECRET_KEY", "TENCENTCLOUD_SECRETKEY");
  const region = envValue("CLOUDBASE_REGION", "NEXT_PUBLIC_CLOUDBASE_REGION") || "ap-shanghai";
  const sessionToken = envValue("CLOUDBASE_SESSION_TOKEN", "TENCENTCLOUD_SESSIONTOKEN");

  const quotaFile = path.join(sourceDir, "quotas.json");
  const memberFile = path.join(sourceDir, "memberships.json");
  const quotaSource = await readJson(quotaFile);
  const memberSource = await readJson(memberFile);

  const quotaRecords = quotaSource?.records && typeof quotaSource.records === "object" ? quotaSource.records : {};
  const memberRecords =
    memberSource?.members && typeof memberSource.members === "object" ? memberSource.members : {};
  const orderRecords = memberSource?.orders && typeof memberSource.orders === "object" ? memberSource.orders : {};

  console.log(`来源目录：${sourceDir}`);
  console.log(
    `待处理：额度 ${Object.keys(quotaRecords).length} 条，会员 ${Object.keys(memberRecords).length} 条，订单 ${Object.keys(orderRecords).length} 条`
  );
  console.log(apply ? (overwrite ? "模式：写入（覆盖已存在）" : "模式：写入（跳过已存在）") : "模式：预演（不写入）");

  if (Object.keys(quotaRecords).length === 0 && Object.keys(memberRecords).length === 0) {
    console.log("没有可迁移的数据，结束。");
    return;
  }

  // 订单去重记录只增不减：已入账的订单号必须保留，避免重复回调再次延长会员
  const orderIds = new Set(Object.keys(orderRecords));
  for (const raw of Object.values(memberRecords)) {
    if (raw && typeof raw === "object" && typeof raw.orderNo === "string" && raw.orderNo) {
      orderIds.add(raw.orderNo);
    }
  }

  if (!apply) {
    console.log(`预演：将处理额度 ${Object.keys(quotaRecords).length} 条、会员 ${Object.keys(memberRecords).length} 条、订单 ${orderIds.size} 条。`);
    console.log("预演不连接数据库；确认无误后加 --apply 实际写入。");
    return;
  }

  const missing = [];
  if (!env) missing.push("CLOUDBASE_ENV_ID");
  if (!secretId) missing.push("CLOUDBASE_SECRET_ID");
  if (!secretKey) missing.push("CLOUDBASE_SECRET_KEY");
  if (missing.length > 0) {
    console.error(`缺少环境变量：${missing.join("、")}`);
    console.error("请先配置 CloudBase 服务端密钥，再运行本脚本。");
    process.exitCode = 1;
    return;
  }

  const sdk = await import("@cloudbase/node-sdk");
  const app = sdk.init({
    env,
    region,
    secretId,
    secretKey,
    ...(sessionToken ? { sessionToken } : {}),
    timeout: 10000,
  });
  const db = app.database();

  await ensureCollection(db, QUOTA_COLLECTION);
  await ensureCollection(db, MEMBERSHIP_COLLECTION);
  await ensureCollection(db, ORDER_COLLECTION);

  const quotaStats = { created: 0, skipped: 0, overwritten: 0 };
  for (const [owner, raw] of Object.entries(quotaRecords)) {
    if (!owner || !raw || typeof raw !== "object") continue;
    const fields = {
      owner,
      balance: numberOrZero(raw.balance),
      usedThisMonth: numberOrZero(raw.usedThisMonth),
      monthKey: typeof raw.monthKey === "string" ? raw.monthKey : "",
      grantedMonth: typeof raw.grantedMonth === "string" ? raw.grantedMonth : "",
      downloaded: strings(raw.downloaded),
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
    await upsertDocument(db.collection(QUOTA_COLLECTION), owner, fields, quotaStats, `额度 ${owner}`);
  }

  const memberStats = { created: 0, skipped: 0, overwritten: 0 };
  for (const [sid, raw] of Object.entries(memberRecords)) {
    if (!sid || !raw || typeof raw !== "object") continue;
    const fields = {
      sid,
      planId: typeof raw.planId === "string" ? raw.planId : "",
      orderNo: typeof raw.orderNo === "string" ? raw.orderNo : "",
      months: Math.max(1, Math.min(36, Number(raw.months) || 1)),
      expiresAt: typeof raw.expiresAt === "string" ? raw.expiresAt : new Date(0).toISOString(),
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
    await upsertDocument(db.collection(MEMBERSHIP_COLLECTION), sid, fields, memberStats, `会员 ${sid}`);
  }

  const orderStats = { created: 0, skipped: 0, overwritten: 0 };
  for (const orderNo of orderIds) {
    if (!orderNo) continue;
    await upsertDocument(
      db.collection(ORDER_COLLECTION),
      orderNo,
      { orderNo, migrated: true, createdAt: new Date().toISOString() },
      orderStats,
      `订单 ${orderNo}`
    );
  }

  const summary = (label, stats) =>
    `${label}：新建 ${stats.created}，覆盖 ${stats.overwritten}，跳过 ${stats.skipped}`;

  console.log(summary("额度", quotaStats));
  console.log(summary("会员", memberStats));
  console.log(summary("订单", orderStats));
}

main().catch((error) => {
  console.error("迁移失败：", error);
  process.exitCode = 1;
});

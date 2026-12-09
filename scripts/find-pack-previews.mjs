#!/usr/bin/env node
/**
 * 从云端采样清单里找出 demo / preview / 试听 音频，作为「包预览音频」候选。
 *
 * 默认只读：只列出候选，不修改任何云端数据。
 * 确认后执行（会删除候选采样记录，并把首个候选挂为对应包的预览）：
 *   node scripts/find-pack-previews.mjs --apply --yes
 *
 * --apply 需要 CloudBase 服务端密钥（可写在 .env.local）：
 *   CLOUDBASE_ENV_ID（或 NEXT_PUBLIC_CLOUDBASE_ENV）
 *   CLOUDBASE_SECRET_ID
 *   CLOUDBASE_SECRET_KEY
 *   CLOUDBASE_REGION（可选，默认 ap-shanghai）
 */

import { promises as fs } from "node:fs";
import path from "node:path";

const MANIFEST_PATH = "samples/manifest.json";
const DEFAULT_BUCKET = "7361-sad666666-d1g0r6r8w3de4da4e-1472053846";
const PREVIEW_PATTERN = /demo|preview|试听/i;

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const confirmed = args.includes("--yes");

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

function bucketName() {
  return envValue("NEXT_PUBLIC_CLOUDBASE_BUCKET") || DEFAULT_BUCKET;
}

function manifestUrl() {
  return `https://${bucketName()}.tcb.qcloud.la/${MANIFEST_PATH}`;
}

function fileNameOf(url) {
  try {
    const parsed = new URL(url, "http://local");
    return decodeURIComponent(parsed.pathname.split("/").pop() || "");
  } catch {
    return String(url || "");
  }
}

function baseNameOf(value) {
  return String(value || "").split("/").pop().replace(/\.[^.]+$/, "");
}

function isPreviewAudio(sample) {
  return (
    sample?.kind === "audio" ||
    typeof sample?.audioUrl === "string"
  ) && (PREVIEW_PATTERN.test(baseNameOf(sample?.title)) || PREVIEW_PATTERN.test(fileNameOf(sample?.audioUrl)));
}

async function fetchManifest() {
  const response = await fetch(`${manifestUrl()}?t=${Date.now()}`, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) throw new Error(`读取云端清单失败（HTTP ${response.status}）：${manifestUrl()}`);
  const parsed = await response.json();
  if (!Array.isArray(parsed)) throw new Error("云端清单格式不是数组，已停止。");
  return parsed;
}

function groupCandidates(records) {
  const groups = new Map();
  for (const record of records) {
    if (!isPreviewAudio(record)) continue;
    const pack = String(record.pack || "未命名采样包");
    const list = groups.get(pack) ?? [];
    list.push(record);
    groups.set(pack, list);
  }
  return groups;
}

async function applyManifest(records, groups) {
  const env = envValue("CLOUDBASE_ENV_ID", "NEXT_PUBLIC_CLOUDBASE_ENV");
  const secretId = envValue("CLOUDBASE_SECRET_ID", "TENCENTCLOUD_SECRETID");
  const secretKey = envValue("CLOUDBASE_SECRET_KEY", "TENCENTCLOUD_SECRETKEY");
  if (!env || !secretId || !secretKey) {
    throw new Error(
      "写入云端清单需要 CLOUDBASE_ENV_ID / CLOUDBASE_SECRET_ID / CLOUDBASE_SECRET_KEY；当前环境缺少这些变量。",
    );
  }

  const removedIds = new Set();
  const previewByPack = new Map();
  const skippedPacks = [];
  for (const [pack, list] of groups) {
    const candidateIds = new Set(list.map((item) => item.id));
    const hasOtherSamples = records.some((record) => record.pack === pack && !candidateIds.has(record.id));
    if (!hasOtherSamples) {
      // 整个包都是 demo/preview：删掉后包会消失，保留原样交给人工处理
      skippedPacks.push(pack);
      continue;
    }
    previewByPack.set(pack, list[0]);
    for (const id of candidateIds) removedIds.add(id);
  }

  if (previewByPack.size === 0) {
    return { removed: 0, updated: 0, skippedPacks };
  }

  const remaining = records.filter((record) => !removedIds.has(record.id));
  const next = remaining.map((record) => {
    const preview = previewByPack.get(record.pack);
    if (!preview) return record;
    return {
      ...record,
      packPreviewUrl: preview.audioUrl,
      packPreviewName: preview.title || baseNameOf(fileNameOf(preview.audioUrl)),
    };
  });

  const cloudbaseModule = await import("@cloudbase/node-sdk");
  const cloudbase = cloudbaseModule.default ?? cloudbaseModule;
  const app = cloudbase.init({
    env,
    region: envValue("CLOUDBASE_REGION", "NEXT_PUBLIC_CLOUDBASE_REGION") || "ap-shanghai",
    secretId,
    secretKey,
  });
  await app.uploadFile({
    cloudPath: MANIFEST_PATH,
    fileContent: Buffer.from(JSON.stringify(next, null, 2), "utf8"),
  });

  return {
    removed: records.length - next.length,
    updated: next.filter((record) => previewByPack.has(record.pack)).length,
    skippedPacks,
  };
}

async function main() {
  await loadEnvFiles();
  const records = await fetchManifest();
  const groups = groupCandidates(records);

  console.log(`清单：${manifestUrl()}`);
  console.log(`共 ${records.length} 条采样，命中 ${groups.size} 个包的 ${Array.from(groups.values()).reduce((sum, list) => sum + list.length, 0)} 个候选项。\n`);

  if (groups.size === 0) {
    console.log("没有找到文件名含 demo / preview / 试听 的音频。");
    return;
  }

  for (const [pack, list] of groups) {
    const configured = records.find((record) => record.pack === pack && record.packPreviewUrl);
    console.log(`■ ${pack}`);
    console.log(`  当前预览：${configured?.packPreviewUrl || "未设置"}`);
    for (const item of list) {
      console.log(`  - ${item.title}  (id: ${item.id})`);
      console.log(`    ${item.audioUrl}`);
    }
    console.log("");
  }

  if (!apply) {
    console.log("以上仅为候选，未写入任何数据。");
    console.log("确认后执行：node scripts/find-pack-previews.mjs --apply --yes");
    console.log("执行时会删除这些候选采样记录，并把每个包的首个候选挂为包预览。");
    return;
  }
  if (!confirmed) {
    console.log("检测到 --apply，但没有 --yes：为避免误写，已停止。确认后请加 --yes。");
    process.exitCode = 1;
    return;
  }

  const result = await applyManifest(records, groups);
  console.log(`已写回云端清单：删除 ${result.removed} 条候选采样，更新 ${result.updated} 条包记录。`);
  if (result.skippedPacks.length > 0) {
    console.log(`以下包的候选是全部采样，删除后会没有采样记录，已跳过：${result.skippedPacks.join("、")}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  if (error?.cause) console.error("原因：", error.cause);
  process.exitCode = 1;
});

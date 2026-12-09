#!/usr/bin/env node
/**
 * 存量 BPM 清洗（默认只预览，不写任何文件）
 *
 * 用法：
 *   node scripts/cleanup-bpm.mjs
 *     读取 data/imported-samples.json，打印将发生的改动
 *   node scripts/cleanup-bpm.mjs --input data/imported-samples.json --apply
 *     清洗后覆盖写回同一文件，写前自动备份到 data/backups/
 *   node scripts/cleanup-bpm.mjs --url https://<bucket>.tcb.qcloud.la/samples/manifest.json --output data/manifest.cleaned.json --apply
 *     从公开清单只读拉取，清洗后写到本地文件（不会上传云端）
 *
 * 规则：
 *   - 每条采样 bpm = 从 title 解析；只认 128 BPM / 90bpm / BPM 128 / _120_ / -90-，范围 40–300
 *   - 解析不到写 0，绝不用包级 BPM 填充单条记录
 *   - 只改 bpm 一个字段，其余字段（预览地址、封面、波形等）原样保留
 *
 * 注意：本脚本只处理本地文件，不会写入云端 manifest；清洗结果需要另行上传。
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const args = process.argv.slice(2);
const apply = args.includes("--apply");

function option(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : "";
}

const inputArg = option("--input");
const urlArg = option("--url");
const outputArg = option("--output");

const BPM_MIN = 40;
const BPM_MAX = 300;

function isValidBpm(value) {
  return Number.isFinite(value) && value >= BPM_MIN && value <= BPM_MAX;
}

/** 与 lib/bpm.ts 的 parseBpmFromText 保持一致 */
function parseBpmFromText(input) {
  if (typeof input === "number") return isValidBpm(input) ? Math.round(input) : 0;
  const text = String(input ?? "").trim();
  if (!text) return 0;
  if (/^\d{2,3}$/.test(text)) {
    const value = Number(text);
    return isValidBpm(value) ? value : 0;
  }
  const suffix = text.match(/(?:^|[^a-z0-9])(\d{2,3})\s*bpm(?=$|[^a-z0-9])/i);
  if (suffix) {
    const value = Number(suffix[1]);
    if (isValidBpm(value)) return value;
  }
  const prefix = text.match(/(?:^|[^a-z0-9])bpm\s*[^0-9]{0,2}(\d{2,3})(?=$|[^a-z0-9])/i);
  if (prefix) {
    const value = Number(prefix[1]);
    if (isValidBpm(value)) return value;
  }
  const range = text.match(/(?:^|[^0-9])(\d{2,3})\s*[-~–]\s*(\d{2,3})(?=$|[^0-9])/);
  if (range) {
    const first = Number(range[1]);
    const second = Number(range[2]);
    if (isValidBpm(first) && isValidBpm(second)) return Math.min(first, second);
  }
  for (const match of text.matchAll(/(?:^|[_-])(\d{2,3})(?=[_-]|$)/g)) {
    const value = Number(match[1]);
    if (isValidBpm(value)) return value;
  }
  return 0;
}

async function loadRecords() {
  if (urlArg) {
    const response = await fetch(urlArg, { cache: "no-store" });
    if (!response.ok) throw new Error(`拉取清单失败：HTTP ${response.status}`);
    const parsed = await response.json();
    if (!Array.isArray(parsed)) throw new Error("清单不是数组");
    return parsed;
  }
  const file = path.resolve(root, inputArg || "data/imported-samples.json");
  if (!fs.existsSync(file)) throw new Error(`找不到输入文件：${path.relative(root, file)}`);
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed)) throw new Error("清单不是数组");
  return parsed;
}

function clean(records) {
  let parsed = 0;
  let changed = 0;
  const samples = [];

  const next = records.map((record) => {
    const title = String(record?.title ?? "");
    const bpm = parseBpmFromText(title);
    if (bpm > 0) parsed += 1;

    // 只改 bpm，其他字段一个都不动
    const updated = { ...record, bpm };
    if (updated.bpm !== record.bpm) {
      changed += 1;
      if (samples.length < 8) samples.push({ title, from: record.bpm, to: updated.bpm });
    }
    return updated;
  });

  return { next, parsed, changed, samples };
}

async function main() {
  const records = await loadRecords();
  const { next, parsed, changed, samples } = clean(records);

  console.log(`\n共 ${records.length} 条采样。`);
  console.log(`逐条解析成功 ${parsed} 条，需要改动 bpm ${changed} 条。`);
  if (samples.length > 0) {
    console.log("\n改动示例：");
    for (const item of samples) {
      console.log(`  · ${item.title}`);
      console.log(`    bpm ${item.from} → ${item.to}`);
    }
  }

  if (!apply) {
    console.log("\n当前为预览模式，未写入任何文件。确认无误后加 --apply。\n");
    return;
  }

  const target = outputArg ? path.resolve(root, outputArg) : inputArg ? path.resolve(root, inputArg) : "";
  if (!target) {
    throw new Error("--apply 需要同时指定 --output（或 --input 本地文件）");
  }

  if (fs.existsSync(target)) {
    const backupDir = path.join(root, "data", "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = path.join(backupDir, `${path.basename(target, ".json")}.${stamp}.json`);
    fs.copyFileSync(target, backup);
    console.log(`已备份原文件到 ${path.relative(root, backup)}`);
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  console.log(`已写入 ${path.relative(root, target)}`);
  console.log("\n下一步：确认 diff 后自行上传到云端 manifest（本脚本不会上传）。\n");
}

main().catch((error) => {
  console.error(`\n✗ ${error.message}\n`);
  process.exit(1);
});

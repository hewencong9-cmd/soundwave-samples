#!/usr/bin/env node
/**
 * 存量调性清洗（默认只预览，不写任何文件）
 *
 * 用法：
 *   node scripts/cleanup-key.mjs
 *     读取 data/imported-samples.json，打印统计
 *   node scripts/cleanup-key.mjs --input <manifest.json> --output <cleaned.json> --apply
 *     清洗后写到指定文件；写前自动备份到 data/backups/
 *   node scripts/cleanup-key.mjs --url https://<bucket>.tcb.qcloud.la/samples/manifest.json --output <cleaned.json> --apply
 *     从公开清单只读拉取，清洗后写到本地文件（不会上传云端）
 *
 * 规则：
 *   - 只改 key 一个字段，其他字段（bpm、packPreviewUrl、packPreviewName 等）原样保留
 *   - keyManual 为 true 的记录永远跳过
 *   - 文件名能解析出调性时，以文件名结果为准（新增或纠正）
 *   - 文件名解析不出调性时，保留原有 key，不清空（可能来自音频分析）
 *
 * 解析逻辑与服务端共用 lib/key-parser.mjs，避免两套规则漂移。
 */
import fs from "node:fs";
import path from "node:path";
import { inferKeyFromName } from "../lib/key-parser.mjs";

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
  let recognized = 0;
  let alreadyCorrect = 0;
  let toFill = 0;
  let toCorrect = 0;
  let unrecognizedKept = 0;
  let bothEmpty = 0;
  let manualSkipped = 0;
  let manualWouldChange = 0;
  const samples = [];

  const next = records.map((record) => {
    const title = String(record?.title ?? "");
    const inferred = inferKeyFromName(title);
    if (inferred) recognized += 1;

    const current = String(record?.key ?? "").trim();
    if (record?.keyManual) {
      manualSkipped += 1;
      if (inferred && inferred !== current) manualWouldChange += 1;
      return record;
    }

    if (!inferred) {
      if (current) unrecognizedKept += 1;
      else bothEmpty += 1;
      return record;
    }

    if (current === inferred) {
      alreadyCorrect += 1;
      return record;
    }

    if (current) toCorrect += 1;
    else toFill += 1;
    if (samples.length < 10) samples.push({ title, from: current || "(空)", to: inferred });
    return { ...record, key: inferred };
  });

  return {
    next,
    stats: {
      recognized,
      alreadyCorrect,
      toFill,
      toCorrect,
      unrecognizedKept,
      bothEmpty,
      manualSkipped,
      manualWouldChange,
      changed: toFill + toCorrect,
    },
    samples,
  };
}

async function main() {
  const records = await loadRecords();
  const { next, stats, samples } = clean(records);

  console.log(`\n共 ${records.length} 条采样。`);
  console.log(`文件名可识别调性：${stats.recognized} 条`);
  console.log(`当前已正确：${stats.alreadyCorrect} 条`);
  console.log(`将新增：${stats.toFill} 条`);
  console.log(`将纠正：${stats.toCorrect} 条`);
  console.log(`解析不到、保留原值：${stats.unrecognizedKept} 条`);
  console.log(`原本就为空：${stats.bothEmpty} 条`);
  console.log(`手动指定跳过：${stats.manualSkipped} 条（其中与文件名不一致 ${stats.manualWouldChange} 条）`);
  if (samples.length > 0) {
    console.log("\n改动示例：");
    for (const item of samples) {
      console.log(`  · ${item.title}`);
      console.log(`    key ${item.from} → ${item.to}`);
    }
  }

  if (!apply) {
    console.log("\n当前为预览模式，未写入任何文件。确认无误后加 --apply。\n");
    return;
  }

  const target = outputArg ? path.resolve(root, outputArg) : inputArg ? path.resolve(root, inputArg) : "";
  if (!target) throw new Error("--apply 需要同时指定 --output（或 --input 本地文件）");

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

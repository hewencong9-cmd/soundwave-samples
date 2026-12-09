/**
 * 回填线上清单缺失的 BPM / 调性。
 *
 * 规则与项目现有推断完全一致：
 *   BPM：lib/bpm.ts 的 parseBpmFromText（40–300；128bpm / BPM 128 / _120_ / -90- / 120-130 / 纯数字）
 *   调性：lib/key-parser.mjs 的 inferKeyFromName（Gm / Gmin / F#min / Key_F#m / _Amin_ / Chord-Em 等）
 *
 * 推断顺序：文件名 title → 包名 pack → 原始相对路径（data/reconciliation.json）的文件名与各级目录。
 * 线上清单的 title 在历史导入时丢掉了目录信息（例如 Chord-Em/、V10_..._120/），
 * 因此用 reconciliation 里的本地相对路径作为“文件名”补充证据；仍然只是文本解析，不做音频分析。
 *
 * 只填空值或 0，不改动已有有效值；写回前重新拉取线上清单按 id 合并，并做全库字段 diff。
 *
 * 用法：
 *   node scripts/backfill-bpm-key.mjs --dry-run   # 只统计，不备份云端、不写清单
 *   node scripts/backfill-bpm-key.mjs             # 备份 → 合并 → 写回 → 校验
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import cloudbase from "@cloudbase/node-sdk";

const ROOT = process.cwd();
const MANIFEST_PATH = "samples/manifest.json";
const BACKUP_DIR = path.join(ROOT, "data", "backups");
const DATA_DIR = path.join(ROOT, "data");
const RECONCILIATION_PATH = path.join(DATA_DIR, "reconciliation.json");
const BUCKET = "7361-sad666666-d1g0r6r8w3de4da4e-1472053846";
const PUBLIC_BASE = `https://${BUCKET}.tcb.qcloud.la`;
const DEPLOY_CLI =
  "C:\\Users\\Administrator\\.trae-cn\\plugins\\trae-remote-official\\deployment\\0.0.43\\skills\\deployment\\bin\\win32-x64\\trae-deploy.exe";
const DEFAULT_DEPLOYMENT_ID = "dep_6b16c4d958a0217695ad268c";

const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const DRY_RUN = args.includes("--dry-run");
const DEPLOYMENT_ID = argValue("--deployment-id") || process.env.TRAE_DEPLOYMENT_ID || DEFAULT_DEPLOYMENT_ID;

const { inferKeyFromName } = await import(
  pathToFileURL(path.join(ROOT, "lib", "key-parser.mjs")).href
);

function log(message) {
  process.stderr.write(`${message}\n`);
}

function localTimestamp() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function loadDeploymentEnv() {
  const merged = { ...process.env };
  if (!merged.CLOUDBASE_SECRET_ID || !merged.CLOUDBASE_SECRET_KEY) {
    log(`读取部署环境：${DEPLOYMENT_ID}`);
    const raw = execFileSync(DEPLOY_CLI, ["deployments", "get", "--deployment-id", DEPLOYMENT_ID], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    const parsed = JSON.parse(raw);
    const config = parsed?.data?.execution_config;
    Object.assign(merged, config?.build?.environment ?? {}, config?.runtime?.environment ?? {});
  }
  const envId = merged.CLOUDBASE_ENV_ID;
  const region = merged.CLOUDBASE_REGION || "ap-shanghai";
  const secretId = merged.CLOUDBASE_SECRET_ID;
  const secretKey = merged.CLOUDBASE_SECRET_KEY;
  if (!envId || !secretId || !secretKey) {
    throw new Error("缺少 CloudBase 环境或密钥，无法写入清单");
  }
  return { envId, region, secretId, secretKey };
}

async function fetchText(url) {
  const separator = url.includes("?") ? "&" : "?";
  const response = await fetch(`${url}${separator}t=${Date.now()}`, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) throw new Error(`请求失败 HTTP ${response.status}: ${url}`);
  return await response.text();
}

async function fetchLiveManifest() {
  const text = await fetchText(`${PUBLIC_BASE}/${MANIFEST_PATH}`);
  return { text, samples: JSON.parse(text) };
}

// ---------- BPM 解析（与 lib/bpm.ts 完全一致，额外返回命中片段用于审计） ----------
const BPM_MIN = 40;
const BPM_MAX = 300;
const validBpm = (value) => Number.isFinite(value) && value >= BPM_MIN && value <= BPM_MAX;

function parseBpmWithEvidence(input) {
  if (typeof input === "number") {
    return validBpm(input)
      ? { value: Math.round(input), evidence: String(input), style: "number" }
      : { value: 0, evidence: "", style: "" };
  }
  const text = String(input ?? "").trim();
  if (!text) return { value: 0, evidence: "", style: "" };

  if (/^\d{2,3}$/.test(text)) {
    const value = Number(text);
    if (validBpm(value)) return { value, evidence: text, style: "pure" };
  }

  let match = text.match(/(?:^|[^a-z0-9])(\d{2,3})\s*bpm(?=$|[^a-z0-9])/i);
  if (match) {
    const value = Number(match[1]);
    if (validBpm(value)) return { value, evidence: match[0].trim(), style: "suffix" };
  }

  match = text.match(/(?:^|[^a-z0-9])bpm\s*[^0-9]{0,2}(\d{2,3})(?=$|[^a-z0-9])/i);
  if (match) {
    const value = Number(match[1]);
    if (validBpm(value)) return { value, evidence: match[0].trim(), style: "prefix" };
  }

  match = text.match(/(?:^|[^0-9])(\d{2,3})\s*[-~–]\s*(\d{2,3})(?=$|[^0-9])/);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    if (validBpm(first) && validBpm(second)) {
      return { value: Math.min(first, second), evidence: match[0].trim(), style: "range" };
    }
  }

  for (const wrapped of text.matchAll(/(?:^|[_-])(\d{2,3})(?=[_-]|$)/g)) {
    const value = Number(wrapped[1]);
    if (validBpm(value)) return { value, evidence: wrapped[0], style: "wrapped" };
  }

  return { value: 0, evidence: "", style: "" };
}

function inferFromTexts(texts) {
  for (const { text, via } of texts) {
    const parsed = parseBpmWithEvidence(text);
    if (parsed.value) return { ...parsed, via, sourceText: text };
  }
  return { value: 0, evidence: "", style: "", via: "", sourceText: "" };
}

function inferKeyFromTexts(texts) {
  for (const { text, via } of texts) {
    const value = inferKeyFromName(text);
    if (value) return { value, via, evidence: text, sourceText: text };
  }
  return { value: "", via: "", evidence: "", sourceText: "" };
}

/** 文件名优先，其次包名，最后原始相对路径（文件名 → 由内到外的目录） */
function textSources(sample, localPath) {
  const sources = [
    { text: sample.title, via: "title" },
    { text: sample.pack, via: "pack" },
  ];
  if (localPath) {
    const segments = String(localPath).split("/").filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      sources.push({ text: segments[i], via: i === segments.length - 1 ? "path-file" : "path-dir" });
    }
  }
  return sources;
}

/** 只看原始相对路径（用于发现目录级推断与已有值的冲突） */
function pathSources(localPath) {
  if (!localPath) return [];
  const segments = String(localPath).split("/").filter(Boolean);
  return segments
    .map((text, index) => ({
      text,
      via: index === segments.length - 1 ? "path-file" : "path-dir",
    }))
    .reverse();
}

const bpmOf = (sample) => Number(sample.bpm) || 0;
const keyOf = (sample) => String(sample.key ?? "").trim();
const isBpmMissing = (sample) => !(bpmOf(sample) > 0);
const isKeyMissing = (sample) => !keyOf(sample);

function stripBpmKey(sample) {
  const { bpm, key, ...rest } = sample;
  return JSON.stringify(rest);
}

function countBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

const KEY_PATTERN = /[a-g][#b]?\s*[-_]?\s*(?:min|minor|maj|major|m|小调|大调)(?=$|[^a-z])|key\s*[-_]?\s*[a-g]/i;

function bpmGapReason(sample, localPath) {
  const text = `${sample.title} ${sample.pack} ${localPath ?? ""}`;
  if (!/\d{2,3}/.test(text)) return "no-2-3-digit";
  return "has-2-3-digit-but-unparsable";
}

function keyGapReason(sample, localPath) {
  const text = `${sample.title} ${sample.pack} ${localPath ?? ""}`;
  return KEY_PATTERN.test(text) ? "pattern-present-but-unparsed" : "no-key-pattern";
}

function readReconciliation() {
  if (!fs.existsSync(RECONCILIATION_PATH)) return { localByUrl: new Map(), packPreview: new Map(), available: false };
  const parsed = JSON.parse(fs.readFileSync(RECONCILIATION_PATH, "utf8"));
  const localByUrl = new Map();
  const packPreview = new Map();
  for (const pack of parsed) {
    if (pack.previewName) packPreview.set(pack.pack, pack.previewName);
    for (const entry of pack.expected ?? []) {
      if (entry.url && entry.local) localByUrl.set(entry.url, entry.local);
    }
  }
  return { localByUrl, packPreview, available: true };
}

function suspiciousFlags(sample, plan, conflictDirs) {
  const flags = [];
  if (!plan.bpm && !plan.key) return flags;

  for (const [field, item] of [
    ["bpm", plan.bpm],
    ["key", plan.key],
  ]) {
    if (!item?.value) continue;
    const sourceText = item.sourceText ?? "";
    if (item.via === "path-dir" || item.via === "path-file") {
      flags.push({
        field,
        severity: "info",
        code: "path-name",
        reason: "数值来自原始相对路径（目录名/文件名）",
        evidence: sourceText,
      });
    }
    if (field === "key" && !/大调|小调/.test(item.value)) {
      flags.push({
        field,
        severity: "warn",
        code: "note-only",
        reason: "只识别到音名，没有大小调，需试听确认",
        evidence: sourceText,
      });
    }
    if (field === "bpm" && item.via !== "title") {
      const value = item.value;
      const catalog = new RegExp(
        `(?:^|[^a-z0-9])(?:vol|ver|version|part|pt|no|nr|num|kit|edition|ed|series|chapter|track|trk|#)[\\s._-]*${value}(?=$|[^0-9])`,
        "i",
      );
      if (catalog.test(sourceText)) {
        flags.push({
          field,
          severity: "warn",
          code: "catalog-number",
          reason: "数字紧邻 vol/kit/编号 等词，可能是编号而非 BPM",
          evidence: sourceText,
        });
      }
      if (value >= 90 && value <= 99 && /(?:19|20)\d{2}/.test(sourceText)) {
        flags.push({
          field,
          severity: "warn",
          code: "year-shadow",
          reason: "同一目录另有 4 位年份，2 位数字可能不是 BPM",
          evidence: sourceText,
        });
      }
    }
    if (conflictDirs[field]?.has(sourceText)) {
      flags.push({
        field,
        severity: "warn",
        code: "dir-conflict",
        reason: "同目录已有有效值与目录推断不一致，需复核",
        evidence: sourceText,
      });
    }
  }
  return flags;
}

async function main() {
  const startedAt = Date.now();
  const ts = localTimestamp();
  const snapshot = await fetchLiveManifest();
  const total = snapshot.samples.length;
  const recon = readReconciliation();
  log(`线上清单 ${total} 条；本地 reconciliation ${recon.available ? `映射 ${recon.localByUrl.size} 条` : "不存在"}`);

  const contextOf = (sample) => recon.localByUrl.get(sample.audioUrl) ?? "";

  const bpmMissing = snapshot.samples.filter(isBpmMissing);
  const keyMissing = snapshot.samples.filter(isKeyMissing);
  const bothMissing = snapshot.samples.filter((sample) => isBpmMissing(sample) && isKeyMissing(sample));
  const eitherMissing = snapshot.samples.filter((sample) => isBpmMissing(sample) || isKeyMissing(sample));

  // 严格口径：只用线上 title / pack
  let strictBpmInferable = 0;
  let strictKeyInferable = 0;
  for (const sample of bpmMissing) {
    if (parseBpmWithEvidence(sample.title).value || parseBpmWithEvidence(sample.pack).value) strictBpmInferable += 1;
  }
  for (const sample of keyMissing) {
    if (inferKeyFromName(sample.title) || inferKeyFromName(sample.pack)) strictKeyInferable += 1;
  }

  // 完整口径：title / pack + 原始相对路径
  const plans = new Map();
  const bpmLayers = { title: 0, pack: 0, "path-file": 0, "path-dir": 0 };
  const keyLayers = { title: 0, pack: 0, "path-file": 0, "path-dir": 0 };
  for (const sample of snapshot.samples) {
    if (!isBpmMissing(sample) && !isKeyMissing(sample)) continue;
    const localPath = contextOf(sample);
    const sources = textSources(sample, localPath);
    const bpm = isBpmMissing(sample) ? inferFromTexts(sources) : { value: 0, via: "", evidence: "" };
    const key = isKeyMissing(sample) ? inferKeyFromTexts(sources) : { value: "", via: "", evidence: "" };
    if (bpm.value) bpmLayers[bpm.via] += 1;
    if (key.value) keyLayers[key.via] += 1;
    if (bpm.value || key.value) plans.set(sample.id, { bpm, key });
  }

  const bpmInferable = [...plans.values()].filter((plan) => plan.bpm.value).length;
  const keyInferable = [...plans.values()].filter((plan) => plan.key.value).length;
  const bothInferable = [...plans.values()].filter((plan) => plan.bpm.value && plan.key.value).length;

  // 自洽性校验：推断值必须能在命中的文件名/目录名里找到依据
  const keyConsistent = (value, text) => {
    const matched = String(value).match(/^([A-G][#b]?)( 大调| 小调)?$/);
    if (!matched) return false;
    const [, note, mode = ""] = matched;
    const upper = String(text).toUpperCase();
    if (!upper.includes(note.toUpperCase())) return false;
    if (mode === " 小调") return /min|minor|小调|m(?![a-z])/i.test(text);
    if (mode === " 大调") return /maj|major|大调/i.test(text);
    return true;
  };
  const planEntries = [...plans.entries()];
  const bpmFills = planEntries.filter(([, plan]) => plan.bpm.value);
  const keyFills = planEntries.filter(([, plan]) => plan.key.value);
  const bpmInconsistent = bpmFills.filter(([, plan]) => !plan.bpm.sourceText.includes(String(plan.bpm.value)));
  const keyInconsistent = keyFills.filter(([, plan]) => !keyConsistent(plan.key.value, plan.key.sourceText));

  log(
    `BPM 空/0：${bpmMissing.length}，严格口径可推断 ${strictBpmInferable}，含原始路径可推断 ${bpmInferable}；` +
      `调性空：${keyMissing.length}，严格口径可推断 ${strictKeyInferable}，含原始路径可推断 ${keyInferable}`,
  );

  // 同目录冲突：已有有效值 vs 仅用原始路径推断（只用于标记可疑，不覆盖）
  const conflictDirs = { bpm: new Set(), key: new Set() };
  const conflictPacks = { bpm: new Set(), key: new Set() };
  let bpmConflicts = 0;
  let keyConflicts = 0;
  const conflictExamples = [];
  for (const sample of snapshot.samples) {
    const localPath = contextOf(sample);
    if (!localPath) continue;
    const sources = pathSources(localPath);
    if (!isBpmMissing(sample)) {
      const inferred = inferFromTexts(sources);
      if (inferred.value && inferred.value !== bpmOf(sample)) {
        bpmConflicts += 1;
        conflictDirs.bpm.add(inferred.sourceText);
        conflictPacks.bpm.add(sample.pack);
        if (conflictExamples.length < 20) {
          conflictExamples.push({
            field: "bpm",
            id: sample.id,
            pack: sample.pack,
            title: sample.title,
            existing: bpmOf(sample),
            inferred: inferred.value,
            sourceText: inferred.sourceText,
          });
        }
      }
    }
    if (!isKeyMissing(sample)) {
      const inferred = inferKeyFromTexts(sources);
      if (inferred.value && inferred.value !== keyOf(sample)) {
        keyConflicts += 1;
        conflictDirs.key.add(inferred.sourceText);
        conflictPacks.key.add(sample.pack);
        if (conflictExamples.length < 40) {
          conflictExamples.push({
            field: "key",
            id: sample.id,
            pack: sample.pack,
            title: sample.title,
            existing: keyOf(sample),
            inferred: inferred.value,
            sourceText: inferred.sourceText,
          });
        }
      }
    }
  }

  // 可疑清单
  const suspicious = [];
  for (const sample of snapshot.samples) {
    const plan = plans.get(sample.id);
    if (!plan) continue;
    for (const flag of suspiciousFlags(sample, plan, conflictDirs)) {
      suspicious.push({
        id: sample.id,
        pack: sample.pack,
        title: sample.title,
        bpmBefore: bpmOf(sample),
        keyBefore: keyOf(sample),
        bpmAfter: plan.bpm.value || bpmOf(sample),
        keyAfter: plan.key.value || keyOf(sample),
        ...flag,
      });
    }
  }
  const suspiciousWarn = suspicious.filter((item) => item.severity === "warn");

  // 仍为空：区分“完全没数字/没有调性词”和“有线索但解析不了”
  const bpmStill = snapshot.samples.filter((sample) => isBpmMissing(sample) && !plans.get(sample.id)?.bpm.value);
  const keyStill = snapshot.samples.filter((sample) => isKeyMissing(sample) && !plans.get(sample.id)?.key.value);

  // 包级 BPM 可用但未按单条回填（与现有“绝不用包级 BPM 填充单条记录”的设计一致）
  const packLevelOnly = bpmStill
    .map((sample) => {
      const packBpm = Number(sample.packBpm) > 0 ? Number(sample.packBpm) : parseBpmWithEvidence(recon.packPreview.get(sample.pack)).value;
      return packBpm ? { pack: sample.pack, packBpm } : null;
    })
    .filter(Boolean);

  const spotChecks = snapshot.samples
    .filter((sample) => plans.has(sample.id))
    .slice(0, 15)
    .map((sample) => {
      const plan = plans.get(sample.id);
      return {
        id: sample.id,
        pack: sample.pack,
        title: sample.title,
        local: contextOf(sample),
        bpmBefore: bpmOf(sample),
        bpmAfter: plan.bpm.value || bpmOf(sample),
        bpmVia: plan.bpm.via,
        bpmEvidence: plan.bpm.sourceText,
        keyBefore: keyOf(sample),
        keyAfter: plan.key.value || keyOf(sample),
        keyVia: plan.key.via,
        keyEvidence: plan.key.sourceText,
      };
    });

  const report = {
    generatedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    manifest: {
      total,
      bpmMissingBefore: bpmMissing.length,
      keyMissingBefore: keyMissing.length,
      bothMissingBefore: bothMissing.length,
      eitherMissingBefore: eitherMissing.length,
      strictBpmInferable,
      strictKeyInferable,
      bpmInferable,
      keyInferable,
      bothInferable,
      recordsToFill: plans.size,
      bpmStillEmpty: bpmStill.length,
      keyStillEmpty: keyStill.length,
    },
    inference: {
      bpmByVia: bpmLayers,
      keyByVia: keyLayers,
      reconciliationMapped: recon.localByUrl.size,
      bpmByEvidence: countBy(bpmFills, ([, plan]) => `${plan.bpm.value} ← ${plan.bpm.sourceText}`).slice(0, 50),
      keyByEvidence: countBy(keyFills, ([, plan]) => `${plan.key.value} ← ${plan.key.sourceText}`).slice(0, 50),
    },
    quality: {
      bpmFills: bpmFills.length,
      bpmValueAppearsInSource: bpmFills.length - bpmInconsistent.length,
      bpmInconsistent: bpmInconsistent.map(([id, plan]) => ({ id, value: plan.bpm.value, sourceText: plan.bpm.sourceText })),
      keyFills: keyFills.length,
      keyValueConsistentWithSource: keyFills.length - keyInconsistent.length,
      keyInconsistent: keyInconsistent.map(([id, plan]) => ({ id, value: plan.key.value, sourceText: plan.key.sourceText })),
    },
    conflictsWithExisting: {
      bpm: bpmConflicts,
      key: keyConflicts,
      affectedPacks: { bpm: [...conflictPacks.bpm], key: [...conflictPacks.key] },
      affectedDirs: { bpm: [...conflictDirs.bpm], key: [...conflictDirs.key] },
      examples: conflictExamples,
    },
    packLevelBpmNotFilled: {
      count: packLevelOnly.length,
      byPack: countBy(packLevelOnly, (item) => `${item.pack} (packBpm ${item.packBpm})`),
    },
    suspicious: {
      warn: suspiciousWarn.length,
      info: suspicious.length - suspiciousWarn.length,
      byCode: countBy(suspiciousWarn, (item) => item.code),
    },
    stillEmpty: {
      bpm: {
        total: bpmStill.length,
        byReason: countBy(bpmStill, (sample) => bpmGapReason(sample, contextOf(sample))),
        byPack: countBy(bpmStill, (sample) => sample.pack).slice(0, 40),
        examples: bpmStill.slice(0, 20).map((sample) => ({
          pack: sample.pack,
          title: sample.title,
          local: contextOf(sample),
          reason: bpmGapReason(sample, contextOf(sample)),
        })),
      },
      key: {
        total: keyStill.length,
        byReason: countBy(keyStill, (sample) => keyGapReason(sample, contextOf(sample))),
        byPack: countBy(keyStill, (sample) => sample.pack).slice(0, 40),
        examples: keyStill.slice(0, 20).map((sample) => ({
          pack: sample.pack,
          title: sample.title,
          local: contextOf(sample),
          reason: keyGapReason(sample, contextOf(sample)),
        })),
      },
    },
    spotChecks,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const backupName = `manifest.${ts}.pre-bpmkey.json`;
  const localBackup = path.join(BACKUP_DIR, backupName);
  fs.writeFileSync(localBackup, snapshot.text);
  report.backup = { local: localBackup };

  const suspiciousPath = path.join(DATA_DIR, `bpm-key-suspicious.${ts}.csv`);
  const csvHeader = "id,pack,title,field,severity,code,reason,evidence,bpmBefore,bpmAfter,keyBefore,keyAfter";
  const csvLines = suspicious.map((item) =>
    [
      item.id,
      item.pack,
      item.title,
      item.field,
      item.severity,
      item.code,
      item.reason,
      item.evidence,
      item.bpmBefore,
      item.bpmAfter,
      item.keyBefore,
      item.keyAfter,
    ]
      .map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`)
      .join(","),
  );
  fs.writeFileSync(suspiciousPath, [csvHeader, ...csvLines].join("\n"));
  report.suspicious.csvPath = suspiciousPath;

  if (DRY_RUN) {
    const reportPath = path.join(DATA_DIR, `bpm-key-backfill-dryrun.${ts}.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    report.reportPath = reportPath;
    log("dry-run：未备份到云端、未写入清单");
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  // ---------- 真实写入 ----------
  const env = loadDeploymentEnv();
  const app = cloudbase.init({
    env: env.envId,
    region: env.region,
    secretId: env.secretId,
    secretKey: env.secretKey,
  });

  const cloudBackupPath = `samples/backups/${backupName}`;
  const backupHash = crypto.createHash("sha256").update(snapshot.text).digest("hex");
  log(`上传云端备份：${cloudBackupPath}`);
  await app.uploadFile({ cloudPath: cloudBackupPath, fileContent: Buffer.from(snapshot.text) });
  const backupUrl = `${PUBLIC_BASE}/${cloudBackupPath}`;
  const verifyBackupText = await fetchText(backupUrl);
  if (crypto.createHash("sha256").update(verifyBackupText).digest("hex") !== backupHash) {
    throw new Error("云端备份校验失败，已停止，未写入清单");
  }
  report.backup.cloudUrl = backupUrl;
  report.backup.sha256 = backupHash;
  log(`云端备份校验通过：${backupUrl}`);

  log("重新拉取线上清单并按 id 合并…");
  const fresh = await fetchLiveManifest();
  const snapshotById = new Map(snapshot.samples.map((sample) => [sample.id, sample]));
  const freshById = new Map(fresh.samples.map((sample) => [sample.id, sample]));

  let driftAdded = 0;
  let driftRemoved = 0;
  let driftChanged = 0;
  for (const sample of fresh.samples) if (!snapshotById.has(sample.id)) driftAdded += 1;
  for (const sample of snapshot.samples) {
    const current = freshById.get(sample.id);
    if (!current) driftRemoved += 1;
    else if (stripBpmKey(current) !== stripBpmKey(sample)) driftChanged += 1;
  }
  report.manifest.drift = { added: driftAdded, removed: driftRemoved, changed: driftChanged };
  if (driftAdded || driftRemoved || driftChanged) {
    log(`注意：回填期间线上清单有变化，新增 ${driftAdded}，删除 ${driftRemoved}，其他字段变化 ${driftChanged}`);
  }

  const filledRecords = [];
  const post = fresh.samples.map((sample) => {
    const plan = plans.get(sample.id);
    if (!plan) return sample;
    let next = sample;
    if (plan.bpm.value && isBpmMissing(sample)) {
      next = { ...next, bpm: plan.bpm.value };
      filledRecords.push({ id: sample.id, field: "bpm", before: bpmOf(sample), after: plan.bpm.value, via: plan.bpm.via, evidence: plan.bpm.sourceText });
    }
    if (plan.key.value && isKeyMissing(sample)) {
      next = { ...next, key: plan.key.value };
      filledRecords.push({ id: sample.id, field: "key", before: keyOf(sample), after: plan.key.value, via: plan.key.via, evidence: plan.key.sourceText });
    }
    return next;
  });

  const bpmFilled = filledRecords.filter((item) => item.field === "bpm").length;
  const keyFilled = filledRecords.filter((item) => item.field === "key").length;
  const bpmStillAfter = post.filter(isBpmMissing).length;
  const keyStillAfter = post.filter(isKeyMissing).length;

  // 全库 diff：只允许 bpm / key 变化
  if (post.length !== fresh.samples.length) throw new Error("合并后条数不一致");
  let changedRecords = 0;
  for (let i = 0; i < post.length; i += 1) {
    const before = fresh.samples[i];
    const after = post[i];
    if (before.id !== after.id) throw new Error(`第 ${i} 条 id 不一致`);
    if (stripBpmKey(before) !== stripBpmKey(after)) {
      throw new Error(`第 ${i} 条除 bpm/key 外发生字段变化：${after.id}`);
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) changedRecords += 1;
    if (bpmOf(before) > 0 && bpmOf(after) !== bpmOf(before)) {
      throw new Error(`第 ${i} 条已有有效 BPM 被改动：${after.id}`);
    }
    if (keyOf(before) && keyOf(after) !== keyOf(before)) {
      throw new Error(`第 ${i} 条已有有效调性被改动：${after.id}`);
    }
    if (after.bpm !== undefined && after.bpm !== null && after.bpm !== "" && !Number.isInteger(Number(after.bpm))) {
      throw new Error(`第 ${i} 条 BPM 不是整数：${after.id}`);
    }
    if (bpmOf(after) > 0 && (bpmOf(after) < BPM_MIN || bpmOf(after) > BPM_MAX)) {
      throw new Error(`第 ${i} 条 BPM 超出范围：${after.id}`);
    }
    if (keyOf(after) && !/^[A-G][#b]?( 大调| 小调)?$/.test(keyOf(after))) {
      throw new Error(`第 ${i} 条调性格式异常：${after.id} ${keyOf(after)}`);
    }
  }
  if (changedRecords !== new Set(filledRecords.map((item) => item.id)).size) {
    throw new Error(`实际改动 ${changedRecords} 条与计划 ${new Set(filledRecords.map((item) => item.id)).size} 条不一致`);
  }

  report.manifest.bpmFilled = bpmFilled;
  report.manifest.keyFilled = keyFilled;
  report.manifest.recordsChanged = changedRecords;
  report.manifest.bpmStillEmptyAfter = bpmStillAfter;
  report.manifest.keyStillEmptyAfter = keyStillAfter;

  const postText = JSON.stringify(post, null, 2);
  const localPost = path.join(BACKUP_DIR, `manifest.${ts}.post-bpmkey.json`);
  fs.writeFileSync(localPost, postText);
  report.backup.post = localPost;

  log(`写回线上清单：BPM ${bpmFilled} 条，调性 ${keyFilled} 条，共改动 ${changedRecords} 条`);
  await app.uploadFile({ cloudPath: MANIFEST_PATH, fileContent: Buffer.from(postText) });
  log(`清单已上传，sha256=${crypto.createHash("sha256").update(postText).digest("hex")}`);

  let verified = false;
  let liveTotal = 0;
  let liveBpmMissing = 0;
  let liveKeyMissing = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const check = await fetchLiveManifest();
    liveTotal = check.samples.length;
    liveBpmMissing = check.samples.filter(isBpmMissing).length;
    liveKeyMissing = check.samples.filter(isKeyMissing).length;
    verified =
      check.samples.length === post.length &&
      check.samples.every(
        (sample, index) =>
          sample.id === post[index].id &&
          bpmOf(sample) === bpmOf(post[index]) &&
          keyOf(sample) === keyOf(post[index]),
      );
    if (verified) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  report.manifest.verifiedAfterWrite = verified;
  report.manifest.liveTotalAfterWrite = liveTotal;
  report.manifest.liveBpmMissingAfterWrite = liveBpmMissing;
  report.manifest.liveKeyMissingAfterWrite = liveKeyMissing;

  report.elapsedSeconds = Math.round((Date.now() - startedAt) / 1000);
  const reportPath = path.join(DATA_DIR, `bpm-key-backfill-report.${ts}.json`);
  const changesPath = path.join(DATA_DIR, `bpm-key-backfill-changes.${ts}.json`);
  fs.writeFileSync(changesPath, JSON.stringify(filledRecords, null, 2));
  report.changesPath = changesPath;
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  report.reportPath = reportPath;

  log(`报告：${reportPath}`);
  log(`变更明细：${changesPath}`);
  log(`线上校验：${verified ? "通过" : "未通过"}，条数 ${liveTotal}，BPM 仍缺 ${liveBpmMissing}，调性仍缺 ${liveKeyMissing}`);
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

main().catch((error) => {
  log(`失败：${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
});

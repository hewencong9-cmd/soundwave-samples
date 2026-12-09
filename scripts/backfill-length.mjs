import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import cloudbase from "@cloudbase/node-sdk";

const ROOT = process.cwd();
const MANIFEST_PATH = "samples/manifest.json";
const BACKUP_DIR = path.join(ROOT, "data", "backups");
const DATA_DIR = path.join(ROOT, "data");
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
const LIMIT = Number(argValue("--limit") || 0);
const CONCURRENCY = Math.min(16, Math.max(8, Number(argValue("--concurrency") || 12)));
const DEPLOYMENT_ID = argValue("--deployment-id") || process.env.TRAE_DEPLOYMENT_ID || DEFAULT_DEPLOYMENT_ID;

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

function readAscii(data, offset, length) {
  if (offset + length > data.length) return "";
  let value = "";
  for (let i = 0; i < length; i += 1) value += String.fromCharCode(data[offset + i]);
  return value;
}
const u16 = (data, offset) => data[offset] | (data[offset + 1] << 8);
const u32 = (data, offset) =>
  (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
const u32be = (data, offset) =>
  ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;

function formatLength(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const total = Math.max(1, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const MP3_BITRATES = {
  "1": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_SAMPLE_RATES = {
  "1": [44100, 48000, 32000],
  "2": [22050, 24000, 16000],
  "2.5": [11025, 12000, 8000],
};

function parseWav(data, totalBytes) {
  if (data.length < 44 || readAscii(data, 0, 4) !== "RIFF" || readAscii(data, 8, 4) !== "WAVE") return null;
  let byteRate = 0;
  let dataOffset = 0;
  let dataSize = 0;
  let position = 12;
  while (position + 8 <= data.length) {
    const id = readAscii(data, position, 4);
    const size = u32(data, position + 4);
    const body = position + 8;
    if (id === "fmt " && body + 16 <= data.length) {
      byteRate = u32(data, body + 8);
    } else if (id === "data") {
      dataOffset = body;
      dataSize = size;
      break;
    }
    const next = body + size + (size % 2);
    if (next <= position) break;
    position = next;
  }
  if (!byteRate || !dataOffset) return null;
  let seconds = 0;
  let basis = "";
  if (dataSize > 0 && dataSize !== 0xffffffff) {
    seconds = dataSize / byteRate;
    basis = "wav-data";
  } else if (totalBytes > dataOffset) {
    seconds = (totalBytes - dataOffset) / byteRate;
    basis = "wav-total";
  }
  if (!(seconds > 0)) return null;
  return { seconds, basis };
}

function parseMp3(data, totalBytes) {
  let position = 0;
  let audioStart = 0;
  if (readAscii(data, 0, 3) === "ID3" && data.length >= 10) {
    const size =
      ((data[6] & 0x7f) << 21) |
      ((data[7] & 0x7f) << 14) |
      ((data[8] & 0x7f) << 7) |
      (data[9] & 0x7f);
    audioStart = 10 + size;
    position = audioStart;
  }
  const scanEnd = Math.min(data.length - 4, position + 256 * 1024);
  for (; position <= scanEnd; position += 1) {
    if (data[position] !== 0xff || (data[position + 1] & 0xe0) !== 0xe0) continue;
    const b1 = data[position + 1];
    const b2 = data[position + 2];
    const b3 = data[position + 3];
    const versionBits = (b1 >> 3) & 3;
    const layerBits = (b1 >> 1) & 3;
    const bitrateIndex = (b2 >> 4) & 15;
    const sampleRateIndex = (b2 >> 2) & 3;
    if (versionBits === 1 || layerBits !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) {
      continue;
    }
    const version = versionBits === 3 ? "1" : versionBits === 2 ? "2" : "2.5";
    const bitrate = MP3_BITRATES[version === "1" ? "1" : "2"][bitrateIndex] * 1000;
    const sampleRate = MP3_SAMPLE_RATES[version][sampleRateIndex];
    if (!bitrate || !sampleRate) continue;
    const channelMode = (b3 >> 6) & 3;
    const sideInfo = version === "1" ? (channelMode === 3 ? 17 : 32) : channelMode === 3 ? 9 : 17;
    const xingOffset = position + 4 + sideInfo;
    let frameCount = 0;
    if (xingOffset + 12 <= data.length) {
      const tag = readAscii(data, xingOffset, 4);
      if (tag === "Xing" || tag === "Info") {
        const flags = u32be(data, xingOffset + 4);
        if (flags & 1) frameCount = u32be(data, xingOffset + 8);
      }
    }
    const samplesPerFrame = version === "1" ? 1152 : 576;
    if (frameCount > 0) {
      return { seconds: (frameCount * samplesPerFrame) / sampleRate, basis: "mp3-xing" };
    }
    let cursor = position;
    let firstBitrate = 0;
    let framesChecked = 0;
    while (cursor + 4 <= data.length && framesChecked < 5) {
      if (data[cursor] !== 0xff || (data[cursor + 1] & 0xe0) !== 0xe0) break;
      const frameB1 = data[cursor + 1];
      const frameB2 = data[cursor + 2];
      const frameVersionBits = (frameB1 >> 3) & 3;
      const frameLayerBits = (frameB1 >> 1) & 3;
      const frameBitrateIndex = (frameB2 >> 4) & 15;
      const frameSampleRateIndex = (frameB2 >> 2) & 3;
      if (
        frameVersionBits === 1 ||
        frameLayerBits !== 1 ||
        frameBitrateIndex === 0 ||
        frameBitrateIndex === 15 ||
        frameSampleRateIndex === 3
      ) {
        break;
      }
      const frameVersion = frameVersionBits === 3 ? "1" : frameVersionBits === 2 ? "2" : "2.5";
      const frameBitrate = MP3_BITRATES[frameVersion === "1" ? "1" : "2"][frameBitrateIndex] * 1000;
      const frameSampleRate = MP3_SAMPLE_RATES[frameVersion][frameSampleRateIndex];
      if (!firstBitrate) firstBitrate = frameBitrate;
      if (frameBitrate !== firstBitrate) return null;
      const padding = (frameB2 >> 1) & 1;
      const frameLength =
        Math.floor((frameVersion === "1" ? 144 : 72) * frameBitrate / frameSampleRate) + padding;
      if (frameLength <= 0) break;
      cursor += frameLength;
      framesChecked += 1;
    }
    if (totalBytes <= audioStart) return null;
    return { seconds: ((totalBytes - audioStart) * 8) / bitrate, basis: "mp3-cbr" };
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchRange(url, endInclusive, timeoutMs, attempts) {
  let lastError = "请求失败";
  let lastStatus = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        headers: { Range: `bytes=0-${endInclusive}` },
        signal: controller.signal,
        cache: "no-store",
      });
      lastStatus = response.status;
      if (response.status !== 206 && response.status !== 200) {
        lastError = `HTTP ${response.status}`;
        if (response.status === 404 || response.status === 403) break;
        throw new Error(lastError);
      }
      const contentRange = response.headers.get("content-range") || "";
      const rangeTotal = Number(contentRange.split("/")[1] || 0);
      const contentLength = Number(response.headers.get("content-length") || 0);
      const totalBytes = rangeTotal || (response.status === 200 ? contentLength : 0);
      if (response.status === 200 && contentLength > endInclusive + 1) {
        throw new Error("服务端未返回 Range 响应");
      }
      const data = new Uint8Array(await response.arrayBuffer());
      return { data, totalBytes: totalBytes || data.length, status: response.status, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lastError = message === "This operation was aborted" ? "请求超时" : message;
      if (attempt < attempts - 1) await sleep(250 * 2 ** attempt + Math.floor(Math.random() * 200));
    } finally {
      clearTimeout(timer);
    }
  }
  return { data: null, totalBytes: 0, status: lastStatus, error: lastError };
}

async function probeDuration(url) {
  const pathname = url.split("?")[0].toLowerCase();
  const ext = pathname.endsWith(".wav") ? ".wav" : pathname.endsWith(".mp3") ? ".mp3" : "";
  if (!ext) return { ok: false, error: "不支持的音频格式", status: null, bytesRead: 0 };
  const steps = ext === ".wav" ? [64 * 1024, 256 * 1024, 1024 * 1024] : [1024 * 1024];
  let lastError = "无法解析音频头";
  let lastStatus = null;
  let bytesRead = 0;
  for (const step of steps) {
    const result = await fetchRange(url, step - 1, 15000, 3);
    if (result.data) {
      bytesRead += result.data.length;
      const parsed = ext === ".wav" ? parseWav(result.data, result.totalBytes) : parseMp3(result.data, result.totalBytes);
      if (parsed && Number.isFinite(parsed.seconds) && parsed.seconds > 0 && parsed.seconds <= 7200) {
        const length = formatLength(parsed.seconds);
        if (length !== "—") {
          return { ok: true, seconds: parsed.seconds, length, basis: parsed.basis, status: result.status, bytesRead };
        }
      }
      lastError = "音频头中没有可用时长";
    } else {
      lastError = result.error || lastError;
    }
    lastStatus = result.status ?? lastStatus;
    if (lastStatus === 404 || lastStatus === 403) break;
  }
  return { ok: false, error: lastError, status: lastStatus, bytesRead };
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function parseLengthSeconds(value) {
  const match = String(value ?? "").trim().match(/^(\d+):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function stripLength(sample) {
  const { length, ...rest } = sample;
  return JSON.stringify(rest);
}

function distribution(values) {
  const buckets = {
    "<=1s": 0,
    "1-5s": 0,
    "5-30s": 0,
    "30-60s": 0,
    "1-3min": 0,
    "3-10min": 0,
    ">10min": 0,
  };
  for (const seconds of values) {
    if (seconds <= 1) buckets["<=1s"] += 1;
    else if (seconds <= 5) buckets["1-5s"] += 1;
    else if (seconds <= 30) buckets["5-30s"] += 1;
    else if (seconds <= 60) buckets["30-60s"] += 1;
    else if (seconds <= 180) buckets["1-3min"] += 1;
    else if (seconds <= 600) buckets["3-10min"] += 1;
    else buckets[">10min"] += 1;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
  return {
    buckets,
    min: sorted[0] ?? 0,
    p50: quantile(0.5),
    p95: quantile(0.95),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

async function main() {
  const startedAt = Date.now();
  const ts = localTimestamp();
  const env = loadDeploymentEnv();
  const app = cloudbase.init({
    env: env.envId,
    region: env.region,
    secretId: env.secretId,
    secretKey: env.secretKey,
  });

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  log("读取线上清单…");
  const snapshot = await fetchLiveManifest();
  const total = snapshot.samples.length;
  const missing = snapshot.samples.filter((sample) => sample.length === "—");
  const missingWav = missing.filter((sample) => sample.audioUrl.split("?")[0].toLowerCase().endsWith(".wav"));
  const missingMp3 = missing.filter((sample) => sample.audioUrl.split("?")[0].toLowerCase().endsWith(".mp3"));
  log(`清单 ${total} 条，待补 ${missing.length} 条（WAV ${missingWav.length}，MP3 ${missingMp3.length}）`);

  const backupName = `manifest.${ts}.pre-length.json`;
  const localBackup = path.join(BACKUP_DIR, backupName);
  fs.writeFileSync(localBackup, snapshot.text);
  const backupHash = crypto.createHash("sha256").update(snapshot.text).digest("hex");
  log(`本地备份：${localBackup}`);

  let backupUrl = "";
  if (!DRY_RUN) {
    const cloudBackupPath = `samples/backups/${backupName}`;
    log(`上传云端备份：${cloudBackupPath}`);
    await app.uploadFile({ cloudPath: cloudBackupPath, fileContent: Buffer.from(snapshot.text) });
    backupUrl = `${PUBLIC_BASE}/${cloudBackupPath}`;
    const verifyText = await fetchText(backupUrl);
    const verifyHash = crypto.createHash("sha256").update(verifyText).digest("hex");
    if (verifyHash !== backupHash) throw new Error("云端备份校验失败，已停止，未写入清单");
    log(`云端备份校验通过：${backupUrl}`);
  }

  const targets = LIMIT > 0 ? missing.slice(0, LIMIT) : missing;
  log(`开始解析 ${targets.length} 条，并发 ${CONCURRENCY}`);
  let done = 0;
  const results = await mapPool(targets, CONCURRENCY, async (sample) => {
    const result = await probeDuration(sample.audioUrl);
    done += 1;
    if (done % 250 === 0 || done === targets.length) {
      log(`进度 ${done}/${targets.length}，耗时 ${((Date.now() - startedAt) / 1000).toFixed(0)}s`);
    }
    return { sample, result };
  });

  const succeeded = results.filter((item) => item.result.ok);
  const failed = results.filter((item) => !item.result.ok);
  const filledById = new Map(succeeded.map((item) => [item.sample.id, item.result.length]));
  log(`解析完成：成功 ${succeeded.length}，失败 ${failed.length}`);

  // 用已有的 2,048 条有效时长做抽样校验，确认解析器没有系统性偏差
  const existing = snapshot.samples.filter((sample) => sample.length !== "—" && sample.audioUrl.split("?")[0].toLowerCase().endsWith(".wav"));
  const validationSample = [];
  const step = Math.max(1, Math.floor(existing.length / 120));
  for (let i = 0; i < existing.length && validationSample.length < 120; i += step) validationSample.push(existing[i]);
  const validation = await mapPool(validationSample, CONCURRENCY, async (sample) => {
    const result = await probeDuration(sample.audioUrl);
    const expected = parseLengthSeconds(sample.length);
    const calculated = result.ok ? Math.round(result.seconds) : null;
    return {
      id: sample.id,
      expected,
      calculated,
      diff: expected !== null && calculated !== null ? calculated - expected : null,
    };
  });
  const validationDiffs = validation.map((item) => item.diff).filter((value) => value !== null);
  const validationMismatches = validation.filter((item) => item.diff === null || Math.abs(item.diff) > 1).length;

  log("重新拉取线上清单并合并…");
  const fresh = await fetchLiveManifest();
  const freshById = new Map(fresh.samples.map((sample) => [sample.id, sample]));
  const snapshotById = new Map(snapshot.samples.map((sample) => [sample.id, sample]));

  let driftAdded = 0;
  let driftRemoved = 0;
  let driftChanged = 0;
  for (const sample of fresh.samples) {
    if (!snapshotById.has(sample.id)) driftAdded += 1;
  }
  for (const sample of snapshot.samples) {
    const current = freshById.get(sample.id);
    if (!current) driftRemoved += 1;
    else if (stripLength(current) !== stripLength(sample)) driftChanged += 1;
  }
  if (driftAdded || driftRemoved || driftChanged) {
    log(`注意：回填期间线上清单有变化，新增 ${driftAdded}，删除 ${driftRemoved}，非时长字段变化 ${driftChanged}`);
  }

  const post = fresh.samples.map((sample) => {
    if (sample.length !== "—") return sample;
    const length = filledById.get(sample.id);
    return length ? { ...sample, length } : sample;
  });
  const filled = post.filter((sample, index) => fresh.samples[index].length === "—" && sample.length !== "—").length;
  const stillMissing = post.filter((sample) => sample.length === "—");
  const existingUnchanged = fresh.samples.every((sample, index) => sample.length !== "—" ? post[index].length === sample.length : true);

  if (post.length !== fresh.samples.length) throw new Error("合并后条数不一致");
  for (let i = 0; i < post.length; i += 1) {
    if (post[i].id !== fresh.samples[i].id) throw new Error(`第 ${i} 条 id 不一致`);
    if (stripLength(post[i]) !== stripLength(fresh.samples[i])) {
      throw new Error(`第 ${i} 条除 length 外发生字段变化：${post[i].id}`);
    }
    if (post[i].length !== "—" && !/^\d+:\d{2}$/.test(post[i].length)) {
      throw new Error(`第 ${i} 条时长格式异常：${post[i].length}`);
    }
  }
  if (!existingUnchanged) throw new Error("已有有效时长被改动");

  const filledSeconds = succeeded.map((item) => item.result.seconds);
  const existingSeconds = fresh.samples
    .filter((sample, index) => fresh.samples[index].length !== "—")
    .map((sample) => parseLengthSeconds(sample.length))
    .filter((value) => value !== null);
  const filledDistribution = distribution(filledSeconds);
  const existingDistribution = distribution(existingSeconds);
  const zeroLength = post.filter((sample) => sample.length === "0:00").length;
  const veryLong = succeeded.filter((item) => item.result.seconds > 600);
  const veryShort = succeeded.filter((item) => item.result.seconds < 1);

  const packStats = new Map();
  for (const sample of fresh.samples) {
    if (!packStats.has(sample.pack)) packStats.set(sample.pack, { total: 0, missing: 0, filled: 0 });
    const stat = packStats.get(sample.pack);
    stat.total += 1;
    if (sample.length === "—") stat.missing += 1;
    if (sample.length === "—" && filledById.has(sample.id)) stat.filled += 1;
  }

  const spot = succeeded
    .filter((_, index) => index % Math.max(1, Math.floor(succeeded.length / 10)) === 0)
    .slice(0, 10)
    .map((item) => ({
      id: item.sample.id,
      pack: item.sample.pack,
      title: item.sample.title,
      before: item.sample.length,
      after: item.result.length,
      seconds: Math.round(item.result.seconds * 10) / 10,
      basis: item.result.basis,
    }));

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    dryRun: DRY_RUN,
    manifest: {
      total,
      missingBefore: missing.length,
      missingWav: missingWav.length,
      missingMp3: missingMp3.length,
      filled,
      failed: failed.length,
      stillMissing: stillMissing.length,
      existingValid: total - missing.length,
      zeroLengthAfter: zeroLength,
      existingValidUnchanged: existingUnchanged,
      drift: { added: driftAdded, removed: driftRemoved, changed: driftChanged },
    },
    validation: {
      sampled: validation.length,
      mismatchesOver1s: validationMismatches,
      avgDiffSeconds:
        validationDiffs.length > 0
          ? Math.round((validationDiffs.reduce((sum, value) => sum + value, 0) / validationDiffs.length) * 100) / 100
          : 0,
    },
    distribution: {
      filled: filledDistribution,
      existing: existingDistribution,
      veryLongOver10min: veryLong.map((item) => ({
        id: item.sample.id,
        pack: item.sample.pack,
        title: item.sample.title,
        length: item.result.length,
      })),
      veryShortUnder1s: veryShort.length,
    },
    spotChecks: spot,
    packStats: [...packStats.entries()]
      .map(([pack, stat]) => ({ pack, ...stat }))
      .sort((a, b) => b.missing - a.missing || b.filled - a.filled),
    failures: failed.map((item) => ({
      id: item.sample.id,
      pack: item.sample.pack,
      title: item.sample.title,
      audioUrl: item.sample.audioUrl,
      error: item.result.error,
      status: item.result.status,
    })),
    backup: {
      local: localBackup,
      cloudUrl: backupUrl,
      sha256: backupHash,
    },
  };

  const reportPath = path.join(DATA_DIR, `length-backfill-report.${ts}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  const changesPath = path.join(DATA_DIR, `length-backfill-changes.${ts}.json`);
  fs.writeFileSync(
    changesPath,
    JSON.stringify(
      succeeded.map((item) => ({
        id: item.sample.id,
        pack: item.sample.pack,
        title: item.sample.title,
        before: item.sample.length,
        after: item.result.length,
        seconds: Math.round(item.result.seconds * 100) / 100,
        basis: item.result.basis,
      })),
      null,
      2,
    ),
  );
  const failuresPath = path.join(DATA_DIR, `length-backfill-failures.${ts}.csv`);
  const csv = [
    "id,pack,title,audioUrl,status,error",
    ...failed.map((item) =>
      [item.sample.id, item.sample.pack, item.sample.title, item.sample.audioUrl, item.result.status ?? "", item.result.error ?? ""]
        .map((value) => `"${String(value).replaceAll('"', '""')}"`)
        .join(","),
    ),
  ].join("\n");
  fs.writeFileSync(failuresPath, csv);
  log(`报告：${reportPath}`);

  if (DRY_RUN) {
    log("dry-run：未写入线上清单");
    console.log(JSON.stringify(report.manifest));
    await sleep(100);
    process.exit(0);
  }

  const postText = JSON.stringify(post, null, 2);
  const localPost = path.join(BACKUP_DIR, `manifest.${ts}.post-length.json`);
  fs.writeFileSync(localPost, postText);
  log(`写回线上清单：即将写入 ${filled} 条时长`);
  await app.uploadFile({ cloudPath: MANIFEST_PATH, fileContent: Buffer.from(postText) });
  const postHash = crypto.createHash("sha256").update(postText).digest("hex");
  log(`清单已上传，sha256=${postHash}`);

  let verified = false;
  let verifyTotal = 0;
  let verifyMissing = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const check = await fetchLiveManifest();
    verifyTotal = check.samples.length;
    verifyMissing = check.samples.filter((sample) => sample.length === "—").length;
    if (check.samples.length === post.length && check.samples.every((sample, index) => sample.id === post[index].id && sample.length === post[index].length)) {
      verified = true;
      break;
    }
    await sleep(1000);
  }

  report.manifest.verifiedAfterWrite = verified;
  report.manifest.liveTotalAfterWrite = verifyTotal;
  report.manifest.liveMissingAfterWrite = verifyMissing;
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  log(`线上校验：${verified ? "通过" : "未通过"}，条数 ${verifyTotal}，仍缺 ${verifyMissing}`);
  console.log(JSON.stringify(report.manifest));
  console.log(
    JSON.stringify({
      distribution: report.distribution,
      validation: report.validation,
      spotChecks: report.spotChecks,
      topPacks: report.packStats.slice(0, 8),
      failures: report.failures.slice(0, 10),
      reportPath,
      changesPath,
      failuresPath,
      backupUrl,
    }),
  );
  await sleep(100);
  process.exit(0);
}

main().catch((error) => {
  log(`失败：${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
});

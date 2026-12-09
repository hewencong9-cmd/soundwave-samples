#!/usr/bin/env node
/**
 * 全量采样包 MIDI 普查 / 补挂
 *
 * 匹配方式不再看文件夹名，而是用「包内音频文件名集合」与「候选源目录/压缩包内音频文件名集合」
 * 的重合度判定同一个包；能在压缩包里列出的 MIDI 会按条目解压后再统一打包上传。
 *
 * 用法：
 *   node scripts/survey-pack-midi.mjs                 # 只普查，输出报告
 *   node scripts/survey-pack-midi.mjs --apply         # 普查后给确认对应的包补挂 MIDI
 *   node scripts/survey-pack-midi.mjs --source "E:\\soundwave采样"
 *
 * 安全约束：
 * - 对应关系存疑 / 压缩包读不了的包不会自动挂；
 * - 写清单前重新拉线上最新 manifest 并版本化备份；
 * - 只给尚无 packMidiUrl 的包写字段，不改动其他包和已有字段。
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const PROJECT = "d:/音乐采样网址/soundwave";
const require = createRequire(path.join(PROJECT, "package.json"));
const { zipSync } = require("fflate");

const TAR = "C:\\Windows\\System32\\tar.exe";
const BUCKET = process.env.SW_BUCKET || "7361-sad666666-d1g0r6r8w3de4da4e-1472053846";
const MANIFEST_URL = `https://${BUCKET}.tcb.qcloud.la/samples/manifest.json`;
const DEPLOY_CLI =
  process.env.TRAE_DEPLOY_CLI ||
  "C:\\Users\\Administrator\\.trae-cn\\plugins\\trae-remote-official\\deployment\\0.0.43\\skills\\deployment\\bin\\win32-x64\\trae-deploy.exe";
const DEPLOYMENT_ID = process.env.TRAE_DEPLOYMENT_ID || "dep_6b13a9c8416eadf92699ea40";

const AUDIO_RE = /\.(wav|mp3|ogg|flac|aif|aiff|m4a)$/i;
const MIDI_RE = /\.(mid|midi)$/i;
const ARCHIVE_RE = /\.(zip|rar|7z)$/i;
const execFileP = promisify(execFile);

function parseArgs(argv) {
  const args = { source: "E:\\soundwave采样", apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--source") args.source = argv[++i];
    else if (argv[i] === "--apply") args.apply = true;
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return args;
}

function normAudio(name) {
  return name
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
}

function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function shortHash(text) {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 10);
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function decodeName(urlName) {
  let value = urlName;
  try {
    value = decodeURIComponent(urlName);
  } catch {
    // 保持原样
  }
  return value.split("?")[0];
}

async function readManifest() {
  const response = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) throw new Error(`读取线上清单失败：HTTP ${response.status}`);
  const parsed = await response.json();
  if (!Array.isArray(parsed)) throw new Error("线上清单不是数组");
  return parsed;
}

function buildPacks(manifest) {
  const packs = new Map();
  for (const sample of manifest) {
    if (!sample?.pack) continue;
    const key = String(sample.pack);
    const state = packs.get(key) ?? {
      pack: key,
      count: 0,
      hasMidi: false,
      audioNames: new Set(),
      slugCounts: new Map(),
    };
    state.count += 1;
    if (sample.packMidiUrl) state.hasMidi = true;
    const audioMatch = /\/samples\/audio\/([^/]+)\//.exec(String(sample.audioUrl || ""));
    if (audioMatch) {
      const slug = decodeName(audioMatch[1]);
      state.slugCounts.set(slug, (state.slugCounts.get(slug) || 0) + 1);
    }
    const url = String(sample.audioUrl || "");
    const fileName = decodeName(url.split("/").filter(Boolean).pop() || "");
    if (fileName) state.audioNames.add(normAudio(fileName));
    packs.set(key, state);
  }
  for (const state of packs.values()) {
    const sorted = [...state.slugCounts.entries()].sort((a, b) => b[1] - a[1]);
    state.slug = sorted[0]?.[0] || "";
  }
  return packs;
}

async function listArchive(file) {
  try {
    const { stdout } = await execFileP(TAR, ["-tf", file], {
      maxBuffer: 128 * 1024 * 1024,
      encoding: "buffer",
      windowsHide: true,
    });
    const entries = Buffer.from(stdout)
      .toString("utf8")
      .split(/\r?\n/)
      .map((line) => line.replace(/\r$/, ""))
      .filter(Boolean);
    return { ok: true, entries };
  } catch (error) {
    const stderr = error?.stderr ? Buffer.from(error.stderr).toString("utf8").trim() : "";
    return { ok: false, error: stderr || String(error?.message || error) };
  }
}

async function extractEntries(archive, entries, dest) {
  let ok = 0;
  const failed = [];
  for (let i = 0; i < entries.length; i += 40) {
    const chunk = entries.slice(i, i + 40);
    try {
      await execFileP(TAR, ["-xf", archive, "-C", dest, ...chunk], {
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
      ok += chunk.length;
    } catch {
      for (const entry of chunk) {
        try {
          await execFileP(TAR, ["-xf", archive, "-C", dest, entry], {
            maxBuffer: 16 * 1024 * 1024,
            windowsHide: true,
          });
          ok += 1;
        } catch {
          failed.push(entry);
        }
      }
    }
  }
  return { ok, failed };
}

async function walkFiles(root) {
  const result = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) result.push(full);
    }
  };
  await walk(root);
  return result;
}

async function scanCandidate(name, dir, topFiles = []) {
  const audioSet = new Set();
  const midiFiles = [];
  const archivePaths = [];
  const archives = [];

  if (dir) {
    const walk = async (current) => {
      let entries;
      try {
        entries = await fs.readdir(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          if (AUDIO_RE.test(entry.name)) audioSet.add(normAudio(entry.name));
          else if (MIDI_RE.test(entry.name)) {
            const stat = await fs.stat(full).catch(() => null);
            if (stat) midiFiles.push({ file: full, rel: path.relative(dir, full), size: stat.size });
          } else if (ARCHIVE_RE.test(entry.name)) {
            archivePaths.push(full);
          }
        }
      }
    };
    await walk(dir);
  }

  for (const file of topFiles) archivePaths.push(file);

  for (const archive of archivePaths) {
    const listed = await listArchive(archive);
    const info = {
      path: archive,
      rel: dir ? path.relative(dir, archive) : path.basename(archive),
      size: (await fs.stat(archive).catch(() => ({ size: 0 }))).size,
      listed,
      midiEntries: [],
      audioNames: new Set(),
    };
    if (listed.ok) {
      for (const entry of listed.entries) {
        const base = path.posix.basename(entry.replace(/\\/g, "/"));
        if (MIDI_RE.test(base)) info.midiEntries.push(entry);
        if (AUDIO_RE.test(base)) info.audioNames.add(normAudio(base));
      }
      for (const audioName of info.audioNames) audioSet.add(audioName);
    }
    archives.push(info);
  }

  return { name, dir, audioSet, midiFiles, archives };
}

function isStrongMatch(item) {
  if (!item) return false;
  // 常规：包内至少一半的音频文件名能在候选里找到；
  // 大批量包常把重复文件重命名，唯一名被放大，此时改用「候选内音频名基本都被包收录」判定。
  return item.coverage >= 0.5 || (item.inter >= 100 && item.candidateCoverage >= 0.6);
}

function matchPack(pack, candidates) {
  const scored = [];
  if (pack.audioNames.size === 0) return { matched: null, scored };
  for (const candidate of candidates) {
    if (candidate.audioSet.size === 0) continue;
    let inter = 0;
    for (const name of pack.audioNames) if (candidate.audioSet.has(name)) inter += 1;
    if (inter >= 5) {
      scored.push({
        candidate,
        inter,
        coverage: inter / pack.audioNames.size,
        candidateCoverage: inter / candidate.audioSet.size,
      });
    }
  }
  scored.sort((a, b) => b.coverage - a.coverage || b.inter - a.inter);
  const best = scored[0] || null;
  const matched = isStrongMatch(best) ? best : null;
  const ambiguous = Boolean(matched && scored[1] && isStrongMatch(scored[1]));
  return { matched, scored, ambiguous };
}

async function gatherMidi(candidate, tempRoot) {
  const items = [];
  const unreadable = [];
  const redundant = [];
  const directNames = new Set(
    candidate.midiFiles.map((file) => path.basename(file.file).toLowerCase()),
  );

  for (const file of candidate.midiFiles) {
    items.push({ file: file.file, rel: file.rel, source: "目录", size: file.size });
  }

  for (const archive of candidate.archives) {
    if (!archive.listed.ok) {
      unreadable.push({ name: archive.rel, error: archive.listed.error });
      continue;
    }
    if (archive.midiEntries.length === 0) continue;
    const dest = path.join(tempRoot, shortHash(archive.path));
    await fs.mkdir(dest, { recursive: true });
    const result = await extractEntries(archive.path, archive.midiEntries, dest);
    if (result.failed.length > 0) {
      // 本地 tar 对部分 RAR 只能列目录、不能按条目解压；
      // 若失败条目的文件名在已解压目录里全部存在，说明压缩包只是重复来源，不算缺 MIDI。
      const uncovered = result.failed.filter(
        (entry) => !directNames.has(path.posix.basename(entry.replace(/\\/g, "/")).toLowerCase()),
      );
      if (uncovered.length > 0) {
        unreadable.push({
          name: archive.rel,
          error: `${uncovered.length} 个 MIDI 条目无法解压（共 ${archive.midiEntries.length} 个）`,
        });
      } else {
        redundant.push({ name: archive.rel, count: result.failed.length });
      }
    }
    for (const file of await walkFiles(dest)) {
      if (!MIDI_RE.test(file)) continue;
      const stat = await fs.stat(file).catch(() => null);
      if (!stat) continue;
      items.push({ file, rel: path.relative(dest, file), source: archive.rel, size: stat.size });
    }
  }

  const seen = new Set();
  const unique = [];
  let bytes = 0;
  for (const item of items) {
    const buffer = await fs.readFile(item.file).catch(() => null);
    if (!buffer) continue;
    const hash = sha256(buffer);
    if (seen.has(hash)) continue;
    seen.add(hash);
    unique.push({ ...item, size: buffer.length, hash, buffer });
    bytes += buffer.length;
  }
  return { files: unique, bytes, unreadable, redundant };
}

async function loadEnv() {
  const { stdout } = await execFileP(DEPLOY_CLI, ["deployments", "get", "--deployment-id", DEPLOYMENT_ID], {
    maxBuffer: 32 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout);
  const env = parsed?.data?.execution_config?.runtime?.environment;
  if (!env?.CLOUDBASE_ENV_ID || !env?.CLOUDBASE_SECRET_ID || !env?.CLOUDBASE_SECRET_KEY) {
    throw new Error("部署配置里缺少 CloudBase 服务端密钥");
  }
  return env;
}

function publicUrlFromFileID(fileID) {
  const match = /^cloud:\/\/([^/]+)\/(.+)$/.exec(String(fileID || "").trim());
  if (!match) throw new Error(`无法解析 fileID：${fileID}`);
  const dot = match[1].indexOf(".");
  if (dot <= 0) throw new Error(`fileID 缺少存储桶：${fileID}`);
  const bucket = match[1].slice(dot + 1);
  const encoded = match[2].split("/").map((part) => encodeURIComponent(part)).join("/");
  return `https://${bucket}.tcb.qcloud.la/${encoded}`;
}

function packFileBase(pack) {
  return String(pack).replace(/[/\\:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
}

async function writeManifestWithPatches(patches) {
  const env = await loadEnv();
  const cloudbase = require("@cloudbase/node-sdk");
  const app = cloudbase.init({
    env: env.CLOUDBASE_ENV_ID,
    region: env.CLOUDBASE_REGION || "ap-shanghai",
    secretId: env.CLOUDBASE_SECRET_ID,
    secretKey: env.CLOUDBASE_SECRET_KEY,
    timeout: 60000,
  });

  const before = await readManifest();
  const backupDir = path.join(PROJECT, "data", "backups");
  await fs.mkdir(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const backupFile = path.join(backupDir, `manifest.${stamp}.survey.json`);
  await fs.writeFile(backupFile, JSON.stringify(before, null, 2), "utf8");

  const beforePacks = buildPacks(before);
  console.log(`\n写前核对：清单 ${before.length} 条 / ${beforePacks.size} 个包，备份 ${backupFile}`);

  const applied = [];
  const skipped = [];
  const byPack = new Map(patches.map((patch) => [patch.pack, patch]));

  for (const patch of patches) {
    const packSamples = before.filter((sample) => String(sample.pack) === patch.pack);
    if (packSamples.length === 0) {
      skipped.push({ pack: patch.pack, reason: "写前清单里找不到该包" });
      continue;
    }
    if (packSamples.some((sample) => sample.packMidiUrl)) {
      skipped.push({ pack: patch.pack, reason: "写前发现该包已有 MIDI，跳过" });
      continue;
    }
    applied.push(patch);
  }

  if (applied.length === 0) {
    console.log("没有可安全写入的包，清单未改动。");
    return { applied, skipped, before, after: before, backupFile };
  }

  const appliedPacks = new Set(applied.map((patch) => patch.pack));
  const final = before.map((sample) => {
    const patch = byPack.get(String(sample.pack));
    if (!patch || !appliedPacks.has(String(sample.pack))) return sample;
    return {
      ...sample,
      packMidiUrl: patch.url,
      packMidiName: patch.name,
      packMidiSize: patch.size,
    };
  });

  if (final.length !== before.length) throw new Error(`清单条数变化：${before.length} -> ${final.length}`);
  const afterPacks = buildPacks(final);
  if (afterPacks.size !== beforePacks.size) throw new Error(`包数变化：${beforePacks.size} -> ${afterPacks.size}`);

  for (const [name, state] of beforePacks) {
    const afterCount = afterPacks.get(name)?.count ?? 0;
    if (afterCount !== state.count) throw new Error(`包 ${name} 条数变化：${state.count} -> ${afterCount}`);
    if (appliedPacks.has(name)) continue;
    const beforeJson = JSON.stringify(before.filter((sample) => String(sample.pack) === name));
    const afterJson = JSON.stringify(final.filter((sample) => String(sample.pack) === name));
    if (beforeJson !== afterJson) throw new Error(`包 ${name} 未在写入范围内却被改动`);
  }

  await app.uploadFile({
    cloudPath: "samples/manifest.json",
    fileContent: Buffer.from(JSON.stringify(final, null, 2), "utf8"),
  });

  const verify = await readManifest();
  const verifyPacks = buildPacks(verify);
  console.log(`清单已写回：${final.length} 条 / ${afterPacks.size} 个包（复核 ${verify.length} 条 / ${verifyPacks.size} 个包）`);
  if (verify.length !== before.length || verifyPacks.size !== beforePacks.size) {
    throw new Error("复核发现清单条数或包数变化");
  }
  for (const patch of applied) {
    const hits = verify.filter((sample) => String(sample.pack) === patch.pack && sample.packMidiUrl).length;
    const total = beforePacks.get(patch.pack)?.count ?? 0;
    console.log(`  复核 ${patch.pack}：${hits}/${total} 条带 MIDI`);
  }
  return { applied, skipped, before, after: verify, backupFile };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = await readManifest();
  const packs = buildPacks(manifest);
  console.log(`线上清单：${manifest.length} 条 / ${packs.size} 个包`);
  console.log(`源目录：${args.source}`);

  const topEntries = await fs.readdir(args.source, { withFileTypes: true });
  const candidates = [];
  for (const entry of topEntries) {
    const full = path.join(args.source, entry.name);
    if (entry.isDirectory()) {
      candidates.push(await scanCandidate(entry.name, full));
    } else if (entry.isFile() && ARCHIVE_RE.test(entry.name)) {
      candidates.push(await scanCandidate(entry.name, null, [full]));
    }
  }
  console.log(`候选源目录/压缩包：${candidates.length} 个`);

  const rows = [];
  for (const pack of packs.values()) {
    const { matched, scored, ambiguous } = matchPack(pack, candidates);
    rows.push({ pack, matched, scored, ambiguous });
  }

  const tempRoot = path.join(process.env.TEMP || PROJECT, `sw-midi-survey-${Date.now()}`);
  await fs.mkdir(tempRoot, { recursive: true });

  const survey = [];
  for (const row of rows) {
    const base = {
      pack: row.pack.pack,
      count: row.pack.count,
      hasMidi: row.pack.hasMidi,
      slug: row.pack.slug,
      candidate: row.matched?.candidate.name || null,
      evidence: row.matched
        ? `音频名重合 ${row.matched.inter}/${row.pack.audioNames.size}（${(row.matched.coverage * 100).toFixed(1)}%），候选覆盖 ${row.matched.inter}/${row.matched.candidate.audioSet.size}`
        : null,
      ambiguous: row.ambiguous,
      alternatives:
        row.matched && row.ambiguous
          ? row.scored.slice(1, 4).map((item) => ({
              name: item.candidate.name,
              inter: item.inter,
              coverage: item.coverage,
            }))
          : [],
      midiCount: 0,
      midiBytes: 0,
      midiSources: [],
      unreadable: [],
      redundant: [],
      status: "",
      files: [],
    };

    if (row.pack.hasMidi) {
      base.status = "已有 MIDI";
    } else if (!row.matched) {
      base.status = "未匹配";
    } else if (row.ambiguous) {
      base.status = "对应关系存疑";
      const gathered = await gatherMidi(row.matched.candidate, tempRoot);
      base.midiCount = gathered.files.length;
      base.midiBytes = gathered.bytes;
      base.unreadable = gathered.unreadable;
      base.redundant = gathered.redundant;
    } else {
      const gathered = await gatherMidi(row.matched.candidate, tempRoot);
      base.midiCount = gathered.files.length;
      base.midiBytes = gathered.bytes;
      base.unreadable = gathered.unreadable;
      base.redundant = gathered.redundant;
      base.files = gathered.files;
      base.midiSources = [...new Set(gathered.files.map((file) => file.source))];
      if (gathered.unreadable.length > 0) base.status = "压缩包无法读取";
      else if (gathered.files.length === 0) base.status = "无 MIDI";
      else base.status = "可补挂";
    }
    survey.push(base);
  }

  console.log("\n=== 普查结果 ===");
  for (const row of survey) {
    console.log(`- ${row.pack}（${row.count} 条）`);
    console.log(
      `  ${row.status} · 候选：${row.candidate ?? "—"}${row.evidence ? ` · ${row.evidence}` : ""}`,
    );
    if (row.ambiguous) {
      console.log(
        `  存疑：${row.alternatives
          .map((alt) => `${alt.name} 重合 ${alt.inter}（${(alt.coverage * 100).toFixed(1)}%）`)
          .join("；")}`,
      );
    }
    if (row.midiCount > 0) {
      console.log(`  MIDI：${row.midiCount} 个，${formatBytes(row.midiBytes)}`);
      if (row.midiSources.length > 0) console.log(`  来源：${row.midiSources.slice(0, 3).join("、")}`);
    }
    if (row.redundant.length > 0) {
      console.log(
        `  压缩包条目与已解压 MIDI 重名、按重复来源忽略：${row.redundant
          .map((item) => `${item.name}（${item.count} 个）`)
          .join("；")}`,
      );
    }
    if (row.unreadable.length > 0) {
      console.log(
        `  无法读取：${row.unreadable.map((item) => `${item.name}（${item.error}）`).join("；").slice(0, 300)}`,
      );
    }
  }

  const attachable = survey.filter((row) => row.status === "可补挂");
  console.log("\n=== 汇总 ===");
  console.log(`已有 MIDI：${survey.filter((row) => row.status === "已有 MIDI").length} 个包`);
  console.log(`可补挂：${attachable.length} 个包，${attachable.reduce((sum, row) => sum + row.midiCount, 0)} 个 MIDI`);
  console.log(`无 MIDI：${survey.filter((row) => row.status === "无 MIDI").length} 个包`);
  console.log(`未匹配：${survey.filter((row) => row.status === "未匹配").length} 个包`);
  console.log(`存疑/无法读取：${survey.filter((row) => ["对应关系存疑", "压缩包无法读取"].includes(row.status)).length} 个包`);

  if (!args.apply) {
    console.log("\n预演模式：未上传、未写清单。确认后加 --apply 执行。");
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
    return;
  }

  if (attachable.length === 0) {
    console.log("\n没有可自动补挂的包。");
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
    return;
  }

  const env = await loadEnv();
  const cloudbase = require("@cloudbase/node-sdk");
  const app = cloudbase.init({
    env: env.CLOUDBASE_ENV_ID,
    region: env.CLOUDBASE_REGION || "ap-shanghai",
    secretId: env.CLOUDBASE_SECRET_ID,
    secretKey: env.CLOUDBASE_SECRET_KEY,
    timeout: 60000,
  });

  const patches = [];
  for (const row of attachable) {
    const slug = String(row.slug || "").replace(/[^a-z0-9-]/gi, "-").toLowerCase();
    if (!slug) {
      console.log(`跳过 ${row.pack}：缺少可用 slug`);
      continue;
    }
    const zipEntries = {};
    for (const file of row.files) {
      zipEntries[`MIDI/${file.rel}`] = new Uint8Array(file.buffer);
    }
    const zipData = zipSync(zipEntries, { level: 9 });
    const cloudPath = `samples/midi/${slug}/${slug}-midi.zip`;
    const upload = await app.uploadFile({ cloudPath, fileContent: Buffer.from(zipData) });
    const url = publicUrlFromFileID(upload.fileID);
    const name = `${packFileBase(row.pack)} MIDI.zip`;
    console.log(
      `已上传 ${row.pack}：${row.files.length} 个 MIDI，${formatBytes(zipData.byteLength)} -> ${cloudPath}`,
    );
    patches.push({ pack: row.pack, url, name, size: zipData.byteLength, midiCount: row.files.length });
  }

  const result = await writeManifestWithPatches(patches);
  console.log("\n=== 写入结果 ===");
  for (const patch of result.applied) {
    console.log(`- ${patch.pack}：${patch.midiCount} 个 MIDI，${formatBytes(patch.size)}`);
  }
  for (const item of result.skipped) console.log(`- 跳过 ${item.pack}：${item.reason}`);
  console.log(`清单备份：${result.backupFile}`);

  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
}

main().catch((error) => {
  console.error("执行失败：", error?.message || error);
  process.exitCode = 1;
});

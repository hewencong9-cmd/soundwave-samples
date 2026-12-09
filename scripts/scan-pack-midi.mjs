#!/usr/bin/env node
/**
 * 存量采样包 MIDI 补挂预检（只读，不写任何数据）
 *
 * 用法：
 *   node scripts/scan-pack-midi.mjs
 *   node scripts/scan-pack-midi.mjs --source "E:\\soundwave采样"
 *   node scripts/scan-pack-midi.mjs --manifest data/imported-samples.json
 *
 * 默认读取线上最新清单（带时间戳绕过 CDN），按音频目录 slug 与源文件夹名做匹配，
 * 统计每个包可直接打包的 .mid / .midi 文件数量与体积，并列出名字里带 MiDi 的压缩包。
 * 只输出报告；上传与清单写入需要人工确认后另行执行。
 */

import { promises as fs } from "node:fs";
import path from "node:path";

const MANIFEST_URL =
  process.env.NEXT_PUBLIC_CLOUDBASE_BUCKET
    ? `https://${process.env.NEXT_PUBLIC_CLOUDBASE_BUCKET}.tcb.qcloud.la/samples/manifest.json`
    : "https://7361-sad666666-d1g0r6r8w3de4da4e-1472053846.tcb.qcloud.la/samples/manifest.json";

const NOISE = new Set([
  "wav", "midi", "mid", "multiformat", "discover", "decibel", "fantastic", "audiostrike",
  "massive", "masssive", "rex2", "acid", "acidwav", "scene", "flare", "spire", "kontakt",
  "maschine", "vol", "volume", "and", "the", "of", "a", "to", "in", "for", "samples", "sample",
  "loops", "loop", "pack", "kits", "kit", "acapellas", "vocals", "vocal",
]);

function parseArgs(argv) {
  const args = {
    source: "E:\\soundwave采样",
    manifest: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--source") args.source = argv[++i];
    else if (argv[i] === "--manifest") args.manifest = argv[++i];
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return args;
}

function tokens(value) {
  return (value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((token) => token.replace(/^\d{2,3}$/, ""))
    .filter((token) => token && !NOISE.has(token));
}

function score(packTokens, folderTokens) {
  if (packTokens.length === 0 || folderTokens.length === 0) return 0;
  const packSet = new Set(packTokens);
  const folderSet = new Set(folderTokens);
  let hit = 0;
  for (const token of packSet) if (folderSet.has(token)) hit += 1;
  const ratio = hit / Math.min(packSet.size, folderSet.size);
  const joined = [...packSet].join("");
  const folderJoined = [...folderSet].join("");
  const bonus = joined && folderJoined && (joined.includes(folderJoined) || folderJoined.includes(joined)) ? 0.25 : 0;
  return ratio + bonus;
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

async function readManifest(localFile) {
  if (localFile) {
    const parsed = JSON.parse(await fs.readFile(localFile, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("本地清单不是数组");
    return { samples: parsed, source: localFile };
  }
  const response = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) throw new Error(`读取线上清单失败：HTTP ${response.status}`);
  const parsed = await response.json();
  if (!Array.isArray(parsed)) throw new Error("线上清单不是数组");
  return { samples: parsed, source: MANIFEST_URL };
}

async function collectMidi(dir) {
  const result = { count: 0, bytes: 0, files: [] };
  const walk = async (current) => {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(mid|midi)$/i.test(entry.name)) {
        const stat = await fs.stat(full).catch(() => null);
        if (!stat) continue;
        result.count += 1;
        result.bytes += stat.size;
        if (result.files.length < 3) result.files.push(path.relative(dir, full));
      }
    }
  };
  await walk(dir);
  return result;
}

async function collectMidiArchives(dir) {
  const archives = [];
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
        continue;
      }
      if (!/\.(zip|rar|7z)$/i.test(entry.name)) continue;
      if (!/midi/i.test(entry.name)) continue;
      const stat = await fs.stat(full).catch(() => null);
      if (stat) archives.push({ name: path.relative(dir, full), bytes: stat.size });
    }
  };
  await walk(dir);
  return archives;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { samples, source } = await readManifest(args.manifest);

  const packs = new Map();
  for (const sample of samples) {
    if (!sample.pack) continue;
    const current = packs.get(sample.pack) ?? { pack: sample.pack, count: 0, midi: false, slugs: new Set() };
    current.count += 1;
    if (sample.packMidiUrl) current.midi = true;
    const match = /\/samples\/audio\/([^/]+)\//.exec(String(sample.audioUrl || ""));
    if (match) current.slugs.add(match[1]);
    packs.set(sample.pack, current);
  }

  let folders = [];
  try {
    folders = (await fs.readdir(args.source, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    throw new Error(`源目录不可读：${args.source}`);
  }
  const folderTokens = folders.map((name) => ({ name, tokens: tokens(name) }));

  const rows = [];
  for (const item of packs.values()) {
    const packTokens = tokens(item.pack);
    const slugText = [...item.slugs].join(" ");
    const scored = folderTokens
      .map((folder) => ({
        ...folder,
        score: Math.max(score(packTokens, folder.tokens), score(tokens(slugText), folder.tokens)),
      }))
      .sort((a, b) => b.score - a.score);
    const best = scored[0];
    const matched = best && best.score >= 0.5 ? best : null;

    let midiFiles = { count: 0, bytes: 0, files: [] };
    let archives = [];
    if (matched) {
      const dir = path.join(args.source, matched.name);
      midiFiles = await collectMidi(dir);
      archives = await collectMidiArchives(dir);
    }
    rows.push({ ...item, matched: matched?.name ?? null, matchScore: matched?.score ?? 0, midiFiles, archives });
  }

  rows.sort((a, b) => Number(Boolean(a.midi)) - Number(Boolean(b.midi)) || a.pack.localeCompare(b.pack));

  console.log(`清单来源：${source}`);
  console.log(`源目录：${args.source}（${folders.length} 个文件夹）`);
  console.log(`采样包：${rows.length} 个，已有 MIDI：${rows.filter((row) => row.midi).length} 个\n`);

  const ready = [];
  const archiveOnly = [];
  const missing = [];

  for (const row of rows) {
    const state = row.midi
      ? "已有 MIDI"
      : row.midiFiles.count > 0
        ? "可补挂"
        : row.archives.length > 0
          ? "仅压缩包"
          : row.matched
            ? "无 MIDI"
            : "未匹配";
    console.log(`- ${row.pack}`);
    console.log(
      `  ${state} · ${row.count} 条记录 · 候选：${row.matched ?? "—"}${
        row.matched ? `（匹配度 ${row.matchScore.toFixed(2)}）` : ""
      }`,
    );
    if (!row.midi && row.midiFiles.count > 0) {
      console.log(`  可直接打包：${row.midiFiles.count} 个 MIDI，${formatBytes(row.midiFiles.bytes)}`);
      ready.push(row);
    } else if (!row.midi && row.archives.length > 0) {
      console.log(
        `  压缩包：${row.archives
          .slice(0, 3)
          .map((archive) => `${archive.name}（${formatBytes(archive.bytes)}）`)
          .join("、")}${row.archives.length > 3 ? ` 等 ${row.archives.length} 个` : ""}`,
      );
      archiveOnly.push(row);
    } else if (!row.midi) {
      missing.push(row);
    }
  }

  console.log("\n=== 汇总 ===");
  console.log(`可立即补挂（已有解压 MIDI）：${ready.length} 个包，${ready.reduce((sum, row) => sum + row.midiFiles.count, 0)} 个文件`);
  console.log(`仅找到 MIDI 压缩包（需先解压）：${archiveOnly.length} 个包`);
  console.log(`未找到 MIDI：${missing.length} 个包`);
  console.log("\n本脚本只读，不会上传文件或修改清单。");
}

main().catch((error) => {
  console.error("预检失败：", error?.message || error);
  process.exitCode = 1;
});

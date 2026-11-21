#!/usr/bin/env node
/**
 * 采样包批量导入（从任意文件夹）
 *
 * 用法：
 *   npm run import:packs -- "E:\音频采样"
 *   npm run import:packs -- "E:\音频采样" --dry-run
 *   npm run import:packs -- "E:\音频采样" --force
 *
 * 规则：
 *   - 源目录下的每个一级子文件夹视为一个采样包
 *   - 包内所有音频（含子文件夹）都会导入
 *   - 包名用文件夹名；slug 取英文部分，纯中文文件夹自动生成 pack-001 这类标识
 *   - 文件夹名含「免费」或 free 时，整包标记为免费
 *   - BPM 从文件夹名或文件名中的 60–200 数字推断，推断不到留 0
 *   - 这一步只生成 imports/<slug>/manifest.json（记录 sourceDir），
 *     音频由 npm run import:samples 复制到站点
 */

import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const importsDir = path.join(root, "imports");
const AUDIO_EXT = new Set([".wav", ".mp3", ".ogg", ".flac"]);
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const source = args.find((arg) => !arg.startsWith("--"));

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function walk(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, results);
    else results.push(full);
  }
  return results;
}

function detectBpm(text) {
  const match = text.match(/(?:^|[^0-9])([6-9][0-9]|1[0-9]{2}|200)(?![0-9])/);
  return match ? Number(match[1]) : 0;
}

function guessGenre(name) {
  if (/鼓|drum|kick|snare|perc|打击|hat/i.test(name)) return "鼓组";
  if (/bass|贝斯|低音|808/i.test(name)) return "贝斯";
  if (/vocal|人声|vox|voice|acapella/i.test(name)) return "人声";
  if (/melod|旋律|chord|和弦|piano|guitar|synth|合成|lead|arp/i.test(name)) return "旋律";
  if (/fx|效果|纹理|texture|ambien|氛围|pad/i.test(name)) return "氛围";
  return "循环";
}

function guessType(relativePath) {
  return /one.?shot|单次|oneshot|kick|snare|clap|hat|rim|tom|perc|fx|impact|riser|stab/i.test(relativePath)
    ? "单次"
    : "循环";
}

function cleanTitle(base) {
  const stripped = base.replace(/^\s*\d{1,3}\s*[-._ ]\s*/, "").replace(/_/g, " ").trim();
  return stripped || base;
}

function uniqueSlug(base, used) {
  let slug = base;
  let index = 2;
  while (used.has(slug)) {
    slug = `${base}-${index}`;
    index += 1;
  }
  used.add(slug);
  return slug;
}

function buildPlan(packDir, index, usedSlugs) {
  const files = walk(packDir);
  const audio = files
    .filter((file) => AUDIO_EXT.has(path.extname(file).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  if (audio.length === 0) return null;

  const name = path.basename(packDir);
  const baseSlug = slugify(name) || `pack-${String(index + 1).padStart(3, "0")}`;
  const slug = uniqueSlug(baseSlug, usedSlugs);
  const free = /免费|free/i.test(name);

  let bpm = detectBpm(name);
  if (!bpm) {
    for (const file of audio.slice(0, 30)) {
      bpm = detectBpm(path.basename(file));
      if (bpm) break;
    }
  }

  const coverFile = files.find(
    (file) =>
      IMAGE_EXT.has(path.extname(file).toLowerCase()) && path.dirname(file) === packDir
  ) ?? files.find((file) => IMAGE_EXT.has(path.extname(file).toLowerCase()));

  const manifest = {
    pack: name,
    slug,
    genre: guessGenre(name),
    bpm,
    free,
    sourceDir: packDir,
    ...(coverFile ? { cover: path.basename(coverFile) } : {}),
    samples: audio.map((file) => {
      const relative = path.relative(packDir, file).split(path.sep).join("/");
      return {
        file: relative,
        title: cleanTitle(path.basename(file, path.extname(file))),
        type: guessType(relative),
      };
    }),
  };

  return { manifest, audioCount: audio.length, cover: coverFile ? path.basename(coverFile) : null };
}

function main() {
  if (!source) {
    fail('请提供采样包目录，例如：npm run import:packs -- "E:\\音频采样"');
  }
  const sourceDir = path.resolve(source);
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    fail(`目录不存在：${sourceDir}`);
  }

  const packDirs = fs
    .readdirSync(sourceDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => path.join(sourceDir, entry.name));

  if (packDirs.length === 0) {
    fail(`目录下没有子文件夹：${sourceDir}`);
  }

  const usedSlugs = new Set();
  const plans = [];
  packDirs.forEach((dir, index) => {
    const plan = buildPlan(dir, index, usedSlugs);
    if (plan) plans.push(plan);
  });

  if (plans.length === 0) {
    fail("没有找到任何音频文件（支持 wav / mp3 / ogg / flac）");
  }

  console.log(`\n源目录：${sourceDir}`);
  console.log(`识别到 ${plans.length} 个采样包：\n`);
  for (const plan of plans) {
    const status = fs.existsSync(path.join(importsDir, plan.manifest.slug, "manifest.json")) ? "已存在" : "新增";
    console.log(
      `  · ${plan.manifest.slug.padEnd(24)} ${plan.manifest.pack}  ${plan.audioCount} 段` +
        `${plan.manifest.free ? " 免费" : ""}${plan.manifest.bpm ? ` ${plan.manifest.bpm}BPM` : ""}  [${status}]`
    );
  }

  if (dryRun) {
    console.log("\n--dry-run 模式，未写入任何文件。\n");
    return;
  }

  let written = 0;
  let skipped = 0;
  for (const plan of plans) {
    const targetDir = path.join(importsDir, plan.manifest.slug);
    const targetFile = path.join(targetDir, "manifest.json");
    if (fs.existsSync(targetFile) && !force) {
      skipped += 1;
      continue;
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(targetFile, JSON.stringify(plan.manifest, null, 2) + "\n", "utf8");
    written += 1;
  }

  console.log(`\n✓ 写入 ${written} 个 manifest.json，跳过 ${skipped} 个已存在的包`);
  console.log("\n下一步：npm run import:samples，然后 npm run build 并重新部署。");
  if (skipped > 0) console.log("提示：加 --force 可以覆盖已存在的 manifest。\n");
  else console.log("");
}

main();

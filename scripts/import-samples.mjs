#!/usr/bin/env node
/**
 * 采样批量导入
 *
 * 用法：
 *   1. 在项目根目录建 imports/<包目录>/，放入音频与一张封面
 *   2. 在包目录内写 manifest.json（也可以由 npm run import:packs 自动生成）：
 *      {
 *        "pack": "街头鼓组",
 *        "slug": "street-drums",
 *        "genre": "鼓组",
 *        "bpm": 74,
 *        "price": 5,
 *        "free": false,
 *        "cover": "cover.jpg",
 *        "sourceDir": "E:\\音频采样\\街头鼓组",   // 可选，音频放在外部目录时使用
 *        "samples": [
 *          { "file": "kick-01.wav", "title": "低频鼓 01", "type": "单次", "tags": ["底鼓"], "key": "C 小调" }
 *        ]
 *      }
 *   调性逐条写在 samples[].key 里；识别不到就留空，不提供整包共用的 key。
 *   3. 运行 npm run import:samples
 *   4. npm run build 后重新部署
 *
 * 参数：--dry-run 只检查不写文件
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const importsDir = path.join(root, "imports");
const publicAudioDir = path.join(root, "public", "audio");
const privateAudioDir = path.join(root, "private", "audio");
const coversDir = path.join(root, "public", "assets", "imported");
const outFile = path.join(root, "lib", "samples.generated.ts");
const dryRun = process.argv.includes("--dry-run");
const AUDIO_EXT = new Set([".wav", ".mp3", ".ogg", ".flac"]);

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

function wavDurationSeconds(buffer) {
  if (buffer.length < 44) return null;
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") return null;
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 20 <= buffer.length) byteRate = buffer.readUInt32LE(offset + 16);
    if (id === "data") {
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!byteRate) return null;
  return dataSize / byteRate;
}

function formatLength(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function readManifest(packDir) {
  const file = path.join(packDir, "manifest.json");
  if (!fs.existsSync(file)) fail(`缺少 manifest.json：${path.relative(root, packDir)}`);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`manifest.json 解析失败（${path.relative(root, file)}）：${error.message}`);
  }
  if (!manifest.pack) fail(`${path.relative(root, file)} 缺少 pack 字段`);
  if (!manifest.slug) fail(`${path.relative(root, file)} 缺少 slug 字段`);
  if (!/^[a-z0-9-]+$/.test(manifest.slug)) fail(`slug 只能用小写字母、数字和连字符：${manifest.slug}`);
  if (!Array.isArray(manifest.samples) || manifest.samples.length === 0) fail(`${manifest.slug} 的 samples 为空`);
  const baseDir = manifest.sourceDir ? path.resolve(root, manifest.sourceDir) : packDir;
  if (!fs.existsSync(baseDir)) fail(`${manifest.slug} 的 sourceDir 不存在：${manifest.sourceDir}`);
  return { manifest, file, baseDir };
}

function buildEntry(manifest, item, baseDir, usedIds) {
  const fileName = String(item.file ?? "");
  const ext = path.extname(fileName).toLowerCase();
  if (!AUDIO_EXT.has(ext)) fail(`${manifest.slug} 不支持的文件类型：${fileName}`);
  const source = path.join(baseDir, fileName);
  if (!fs.existsSync(source)) fail(`${manifest.slug} 找不到音频文件：${fileName}`);

  const base = slugify(fileName) || "sample";
  let id = `${manifest.slug}-${base}`;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${manifest.slug}-${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);

  const buffer = ext === ".wav" ? fs.readFileSync(source) : null;
  const seconds = buffer ? wavDurationSeconds(buffer) : null;
  const cover = manifest.cover ? `/assets/imported/${manifest.slug}${path.extname(manifest.cover).toLowerCase()}` : "/assets/cover-lofi.jpg";

  return {
    entry: {
      id,
      title: item.title ?? base,
      pack: manifest.pack,
      type: item.type ?? manifest.type ?? "循环",
      genre: item.genre ?? manifest.genre ?? "氛围",
      bpm: Number(item.bpm ?? manifest.bpm ?? 0) || 0,
      key: item.key ?? "",
      tags: Array.isArray(item.tags) ? item.tags : [],
      length: item.length ?? formatLength(seconds),
      audioUrl: `/audio/${id}${ext}`,
      imageUrl: cover,
      price: Number(item.price ?? manifest.price ?? 0) || 0,
      downloads: "0",
      description: item.description ?? `${manifest.pack} · ${item.title ?? base}`,
      free: Boolean(item.free ?? manifest.free ?? false),
      uploaded: false,
    },
    source,
    ext,
  };
}

function main() {
  if (!fs.existsSync(importsDir)) {
    if (!dryRun) {
      fs.writeFileSync(
        outFile,
        `import type { Sample } from "@/lib/data";\n\nexport const generatedSamples: Sample[] = [];\n`,
        "utf8"
      );
    }
    console.log("\nimports/ 目录不存在，已清空 generatedSamples。请按下面结构准备素材后重试：\n");
    console.log("  imports/street-drums/");
    console.log("    manifest.json");
    console.log("    cover.jpg");
    console.log("    kick-01.wav\n");
    console.log("manifest.json 示例见 scripts/import-samples.mjs 顶部注释。\n");
    return;
  }

  const packDirs = fs
    .readdirSync(importsDir, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map((item) => path.join(importsDir, item.name));

  if (packDirs.length === 0) {
    console.log("\nimports/ 里还没有包目录。\n");
    return;
  }

  const entries = [];
  const copies = [];
  const usedSlugs = new Set();
  const usedIds = new Set();

  for (const packDir of packDirs) {
    const { manifest, baseDir } = readManifest(packDir);
    if (usedSlugs.has(manifest.slug)) fail(`slug 重复：${manifest.slug}`);
    usedSlugs.add(manifest.slug);

    if (manifest.cover) {
      const coverSource = path.join(baseDir, manifest.cover);
      if (!fs.existsSync(coverSource)) fail(`${manifest.slug} 找不到封面：${manifest.cover}`);
      copies.push({
        from: coverSource,
        to: path.join(coversDir, `${manifest.slug}${path.extname(manifest.cover).toLowerCase()}`),
      });
    }

    for (const item of manifest.samples) {
      const { entry, source, ext } = buildEntry(manifest, item, baseDir, usedIds);
      entries.push(entry);
      const targetName = `${entry.id}${ext}`;
      copies.push({ from: source, to: path.join(publicAudioDir, targetName) });
      copies.push({ from: source, to: path.join(privateAudioDir, targetName) });
    }
  }

  if (entries.length === 0) {
    if (!dryRun) {
      fs.writeFileSync(
        outFile,
        `import type { Sample } from "@/lib/data";\n\nexport const generatedSamples: Sample[] = [];\n`,
        "utf8"
      );
    }
    console.log("\n没有可导入的采样，已清空 generatedSamples。\n");
    return;
  }

  console.log(`\n发现 ${packDirs.length} 个包，共 ${entries.length} 段采样。`);
  console.log(`音频将复制到 public/audio 与 private/audio，封面复制到 public/assets/imported。`);

  if (dryRun) {
    for (const entry of entries) console.log(`  · ${entry.id}  ${entry.title}  (${entry.length})`);
    console.log("\n--dry-run 模式，未写入任何文件。\n");
    return;
  }

  fs.mkdirSync(publicAudioDir, { recursive: true });
  fs.mkdirSync(privateAudioDir, { recursive: true });
  fs.mkdirSync(coversDir, { recursive: true });
  for (const copy of copies) {
    fs.mkdirSync(path.dirname(copy.to), { recursive: true });
    fs.copyFileSync(copy.from, copy.to);
  }

  const body = entries
    .map((entry) => `  ${JSON.stringify(entry, null, 2).replace(/\n/g, "\n  ")}`)
    .join(",\n");

  const output = `import type { Sample } from "@/lib/data";

/**
 * 批量导入生成的采样数据。
 * 由 node scripts/import-samples.mjs 自动生成，请勿手动编辑。
 * 生成时间：${new Date().toISOString()}
 */
export const generatedSamples: Sample[] = [
${body},
];
`;

  fs.writeFileSync(outFile, output, "utf8");

  console.log(`\n✓ 已写入 ${path.relative(root, outFile)}`);
  console.log(`✓ 复制了 ${copies.length} 个文件`);
  console.log("\n下一步：npm run build，然后重新部署。\n");
}

main();

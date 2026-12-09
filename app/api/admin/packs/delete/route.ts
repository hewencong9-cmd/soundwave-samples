import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { fetchManifest } from "@/lib/samples-manifest";
import {
  readImportedSamples,
  withImportLock,
  writeImportedSamples,
  type ImportedSample,
} from "@/lib/import-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENV_ID = (process.env.NEXT_PUBLIC_CLOUDBASE_ENV ?? "").toLowerCase();

interface DeletionPlan {
  pack: string;
  /** 删除后的完整清单，由管理员浏览器写回云存储 */
  manifest: ImportedSample[];
  removed: ImportedSample[];
  /** 仅属于这个包、且没有被剩余记录引用的云存储 fileID */
  fileIDs: string[];
}

type LoadResult =
  | { ok: true; manifest: ImportedSample[]; source: "cloud" | "local" }
  | { ok: false; status: number; error: string };

/**
 * 把清单里的公开访问地址还原成云存储 fileID。
 * 只接受 samples/audio 与 samples/covers 下的对象，避免误删其他资源。
 */
function cloudFileID(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;

  let authority: string;
  let objectPath: string;

  if (raw.startsWith("cloud://")) {
    const match = /^cloud:\/\/([^/]+)\/(.+)$/.exec(raw);
    if (!match) return null;
    authority = match[1];
    objectPath = match[2];
  } else {
    const match = /^https:\/\/([^/]+)\.tcb\.qcloud\.la\/(.+)$/i.exec(raw);
    if (!match || !ENV_ID) return null;
    authority = `${ENV_ID}.${match[1]}`;
    objectPath = match[2]
      .split("/")
      .map((part) => {
        try {
          return decodeURIComponent(part);
        } catch {
          return part;
        }
      })
      .join("/");
  }

  const segments = objectPath.split("/");
  if (segments.length < 3) return null;
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null;
  if (segments[0] !== "samples" || (segments[1] !== "audio" && segments[1] !== "covers")) return null;

  return `cloud://${authority}/${objectPath}`;
}

function referencedFiles(samples: ImportedSample[], target: Set<string>): void {
  for (const sample of samples) {
    for (const url of [sample.audioUrl, sample.imageUrl, sample.previousImageUrl]) {
      const fileID = cloudFileID(url);
      if (fileID) target.add(fileID);
    }
  }
}

/** 计算删除范围：该包全部记录 + 这些记录独占的云存储音频/封面对象 */
function planDeletion(pack: string, manifest: ImportedSample[]): DeletionPlan {
  const removed = manifest.filter((sample) => sample && sample.pack === pack);
  const next = manifest.filter((sample) => !(sample && sample.pack === pack));

  const targetFiles = new Set<string>();
  referencedFiles(removed, targetFiles);
  // 如果某个封面/音频仍被其他包的记录引用，则保留它，避免误删共享对象
  const stillReferenced = new Set<string>();
  referencedFiles(next, stillReferenced);
  for (const fileID of stillReferenced) targetFiles.delete(fileID);

  return { pack, manifest: next, removed, fileIDs: [...targetFiles] };
}

async function loadManifestForDeletion(): Promise<LoadResult> {
  const remote = await fetchManifest();
  if (remote) return { ok: true, manifest: remote, source: "cloud" };

  // 线上以云端清单为准：读取失败时宁可中止，也不能拿构建期旧数据覆盖云端
  if (process.env.NODE_ENV === "production") {
    return { ok: false, status: 502, error: "云端采样清单读取失败，已中止删除，未做任何修改。" };
  }

  return { ok: true, manifest: await readImportedSamples(), source: "local" };
}

function noStore(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** 预览删除范围：采样条数与云存储文件数，供确认框展示 */
export async function GET(request: Request) {
  if (!(await isAdminRequest())) {
    return noStore({ ok: false, error: "没有管理员权限" }, 401);
  }

  const pack = (new URL(request.url).searchParams.get("pack") ?? "").trim();
  if (!pack) return noStore({ ok: false, error: "缺少要删除的采样包名称" }, 400);

  const loaded = await loadManifestForDeletion();
  if (!loaded.ok) return noStore({ ok: false, error: loaded.error }, loaded.status);

  const plan = planDeletion(pack, loaded.manifest);
  if (plan.removed.length === 0) {
    return noStore({ ok: false, error: "采样包里没有找到可删除的采样" }, 404);
  }

  return noStore({
    ok: true,
    pack,
    samples: plan.removed.length,
    files: plan.fileIDs.length,
    sampleIds: plan.removed.map((sample) => sample.id),
  });
}

/**
 * 删除采样包。
 * 顺序：先从清单移除记录（返回给管理员浏览器写回云存储），再由浏览器删除云端文件。
 * 这样即使文件删除失败，站点也只会留下无人引用的孤儿文件，不会出现列表指向已删除对象；
 * 孤儿文件可以按返回的 fileIDs 重试清理。
 */
export async function DELETE(request: Request) {
  if (!(await isAdminRequest())) {
    return noStore({ ok: false, error: "没有管理员权限" }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return noStore({ ok: false, error: "无法读取提交内容" }, 400);
  }

  const pack = String(payload.pack ?? "").trim();
  const confirm = String(payload.confirm ?? "").trim();
  if (!pack) return noStore({ ok: false, error: "缺少要删除的采样包名称" }, 400);
  if (confirm !== pack) {
    return noStore({ ok: false, error: "输入的包名与要删除的采样包不一致" }, 400);
  }

  return withImportLock(async () => {
    const loaded = await loadManifestForDeletion();
    if (!loaded.ok) return noStore({ ok: false, error: loaded.error }, loaded.status);

    const plan = planDeletion(pack, loaded.manifest);
    if (plan.removed.length === 0) {
      return noStore({ ok: false, error: "采样包里没有找到可删除的采样" }, 404);
    }

    // 线上清单由浏览器写回云存储；本地开发没有云端清单时直接落盘
    if (loaded.source === "local") {
      await writeImportedSamples(plan.manifest).catch(() => undefined);
    }

    return noStore({
      ok: true,
      pack,
      removedSamples: plan.removed.length,
      removedFiles: plan.fileIDs.length,
      sampleIds: plan.removed.map((sample) => sample.id),
      fileIDs: plan.fileIDs,
      manifest: plan.manifest,
      source: loaded.source,
    });
  });
}

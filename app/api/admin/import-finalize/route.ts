import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import {
  findCoverUrl,
  readImportedSamples,
  slugify,
  withImportLock,
  writeImportedSamples,
} from "@/lib/import-store";
import { parseBpmFromText } from "@/lib/bpm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 逐文件上传完成后，用最终元数据统一收口 */
export async function POST(request: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "无法读取提交内容" }, { status: 400 });
  }

  const slug = slugify(String(payload.slug ?? ""));
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return NextResponse.json({ ok: false, error: "目录 slug 只能使用小写字母、数字和连字符" }, { status: 400 });
  }

  const pack = String(payload.pack ?? "").trim() || slug;
  const genre = String(payload.genre ?? "").trim() || "氛围";
  const packBpm = parseBpmFromText(String(payload.bpm ?? ""));
  const packDescription = String(payload.packDescription ?? "").trim();
  const previewUrl = String(payload.previewUrl ?? "").trim();
  const previewName = String(payload.previewName ?? "").trim();
  const midiUrl = String(payload.midiUrl ?? "").trim();
  const midiName = String(payload.midiName ?? "").trim();
  const midiSize = Number(payload.midiSize ?? 0);
  const free = Boolean(payload.free);

  return withImportLock(async () => {
    const existing = await readImportedSamples();
    // 只有本次确实落盘了封面才覆盖；混合上传（部分直传）时保留云端封面
    const coverUrl = await findCoverUrl(slug);
    const prefix = `imported-${slug}-`;
    let updated = 0;

    const next = existing.map((sample) => {
      if (!sample.id.startsWith(prefix)) return sample;
      updated += 1;
      return {
        ...sample,
        pack,
        genre,
        // 包级 BPM 只写 packBpm，绝不覆盖逐条解析出的 bpm
        packBpm: packBpm || sample.packBpm,
        free,
        imageUrl: coverUrl ?? sample.imageUrl,
        description: `${pack} · ${sample.title}`,
        packDescription: packDescription || sample.packDescription,
        packPreviewUrl: previewUrl || sample.packPreviewUrl,
        packPreviewName: previewName || sample.packPreviewName,
        packMidiUrl: midiUrl || sample.packMidiUrl,
        packMidiName: midiName || sample.packMidiName,
        packMidiSize: midiSize > 0 ? midiSize : sample.packMidiSize,
      };
    });

    await writeImportedSamples(next);
    return NextResponse.json({ ok: true, updated, pack, slug, cover: coverUrl });
  });
}

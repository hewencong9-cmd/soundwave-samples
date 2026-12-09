import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { readSamples } from "@/lib/sample-store";
import { inferKeyFromName } from "@/lib/sample-infer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 清理历史记录里被整包套上的假调性。
 * 逐条按该采样自己的标题重新推断：能解析出真实调性的保留或修正，解析不到的清空。
 * 服务端只负责算，写回云存储清单仍由管理员浏览器用 SDK 完成。
 */
export async function POST() {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ ok: false, error: "没有管理员权限" }, { status: 401 });
  }

  const samples = await readSamples();
  let cleared = 0;
  let corrected = 0;
  let kept = 0;
  let empty = 0;

  const next = samples.map((sample) => {
    const inferred = inferKeyFromName(sample.title);
    const current = String(sample.key ?? "").trim();
    if (!current) {
      empty += 1;
      return sample;
    }
    if (current === inferred) {
      kept += 1;
      return sample;
    }
    if (!inferred) {
      cleared += 1;
      return { ...sample, key: "" };
    }
    corrected += 1;
    return { ...sample, key: inferred };
  });

  return NextResponse.json({
    ok: true,
    total: samples.length,
    cleared,
    corrected,
    kept,
    empty,
    manifest: next,
  });
}

import type { Metadata } from "next";
import { SpliceBrowser } from "@/components/SpliceBrowser";
import { readSamples } from "@/lib/sample-store";
import { normalizePackCovers } from "@/lib/pack-cover";

export const metadata: Metadata = {
  title: "采样库 | soundwave",
  description: "按流派、类型与速度浏览专业制作人的采样与循环。",
};

// 目录随管理员上传实时变化，按请求读取，保证首屏封面与最新清单一致
export const dynamic = "force-dynamic";

interface SoundsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function SoundsPage({ searchParams }: SoundsPageProps) {
  const params = await searchParams;
  const samples = normalizePackCovers(await readSamples());
  const pack = firstValue(params.pack) || null;
  const sort = firstValue(params.sort);

  return (
    <SpliceBrowser
      initialSamples={samples}
      initialPack={pack}
      initialQuery={firstValue(params.q)}
      initialSort={sort === "downloads" || sort === "bpm" ? sort : undefined}
    />
  );
}

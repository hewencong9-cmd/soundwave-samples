"use client";

import Image from "next/image";
import Link from "next/link";
import { Pause, Play } from "lucide-react";
import { samplePacks, samples } from "@/lib/data";
import { usePlayerStore } from "@/stores/playerStore";
import { SiteFooter } from "@/components/SiteFooter";

export function PacksPage() {
  const { currentSound, isPlaying, setCurrentSound, setPlaylist, setIsPlaying } = usePlayerStore();

  const playPack = (title: string) => {
    const list = samples.filter((sample) => sample.pack === title);
    if (list.length === 0) return;
    const active = currentSound && list.some((sound) => sound.id === currentSound.id);
    if (active) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist(list);
    setCurrentSound(list[0]);
  };

  const isPackPlaying = (title: string) =>
    Boolean(isPlaying && currentSound && samples.some((sample) => sample.pack === title && sample.id === currentSound.id));

  return (
    <div className="bg-app">
      <div className="mx-auto max-w-[1500px] px-4 pb-16 pt-5 md:px-6 lg:px-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[13px] font-semibold tracking-wider text-accent-ink">采样包</p>
            <h1 className="mt-2 text-[30px] font-bold leading-tight tracking-[-0.03em] md:text-[36px]">成套的声音，一次带走</h1>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
              每个采样包围绕一种情绪与风格打造：鼓组、旋律、贝斯与纹理彼此匹配，打开工程就能开始做。</p>
          </div>
          <span className="text-[14px] text-muted">共 <b className="text-ink">{samplePacks.length}</b> 个主题包</span>
        </div>

        {samplePacks.length === 0 && (
          <div className="mt-6 rounded-[14px] border border-dashed border-line bg-card px-6 py-16 text-center">
            <p className="text-[16px] font-semibold">还没有采样包</p>
            <p className="mt-1 text-[13px] text-muted">导入采样后，这里会自动按包展示。</p>
          </div>
        )}

        <div className={samplePacks.length === 0 ? "hidden" : "mt-6 grid gap-4 md:grid-cols-2"}>
          {samplePacks.map((pack, index) => (
            <article key={pack.slug} className="overflow-hidden rounded-[14px] border border-line bg-card shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-all hover:-translate-y-0.5 hover:shadow-[0_12px_32px_rgba(16,24,40,0.10)]">
              <div className="relative aspect-[16/10] overflow-hidden bg-paper">
                <Image
                  src={pack.image}
                  alt={`${pack.title} 采样包`}
                  fill
                  sizes="(max-width: 768px) 100vw, 50vw"
                  className="object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
                <span className="absolute left-3 top-3 rounded-full bg-card/90 px-2.5 py-1 text-[11px] font-semibold text-ink-soft">
                  {String(index + 1).padStart(2, "0")} · {pack.tag}
                </span>
                <span className="absolute right-3 top-3 rounded-full bg-card/90 px-2.5 py-1 text-[11px] font-semibold text-ink-soft">
                  {pack.bpm}
                </span>
                <button
                  onClick={() => playPack(pack.title)}
                  aria-label={isPackPlaying(pack.title) ? "暂停采样" : "试听采样"}
                  className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-accent text-white shadow-md transition-colors hover:bg-accent-strong"
                >
                  {isPackPlaying(pack.title) ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
                </button>
              </div>

              <div className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[22px] font-semibold leading-tight">{pack.title}</h2>
                    <p className="mt-1 text-[14px] leading-relaxed text-muted">{pack.description}</p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-4 border-t border-line pt-3 text-[12px] text-muted">
                  <span>采样数 <b className="text-ink">{pack.count}</b></span>
                  <span>格式 <b className="text-ink">无损 24 bit</b></span>
                  <span>下载 <b className="text-ink">每月 45 次</b></span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/sounds?pack=${encodeURIComponent(pack.title)}`} className="btn btn-coral !h-9 !px-3.5 !text-[13px]">
                    查看并下载整包
                  </Link>
                  <Link href={`/sounds?pack=${encodeURIComponent(pack.title)}`} className="btn btn-line !h-9 !px-3.5 !text-[13px]">
                    查看包含的采样 →                  </Link>
                  <button onClick={() => playPack(pack.title)} className="btn btn-line !h-9 !px-3.5 !text-[13px]">
                    {isPackPlaying(pack.title) ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="size-3.5" fill="currentColor" />}
                    试听
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>

        <div className="mt-6 flex flex-col items-start justify-between gap-4 rounded-[14px] border border-cta-line bg-cta px-5 py-6 text-cta-ink md:flex-row md:items-center">
          <div>
            <p className="text-[18px] font-semibold">订阅后，每月 45 次下载额度</p>
            <p className="mt-1 text-[14px] text-cta-muted">每月 29.9 元，额度可滚存，已下载采样永久可用。</p>
          </div>
          <div className="flex gap-2">
            <Link href="/pricing" className="btn btn-coral !h-9 !px-4 !text-[13px]">订阅会员</Link>
            <Link href="/sounds" className="btn !h-9 !px-4 !text-[13px] border border-cta-muted/35 text-cta-ink">逛逛采样库</Link>
          </div>
        </div>
      </div>

      <SiteFooter />
    </div>
  );
}

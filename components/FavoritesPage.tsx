"use client";

import Link from "next/link";
import { Heart, Play } from "lucide-react";
import { samples } from "@/lib/data";
import { SpliceSoundCard } from "@/components/SpliceSoundCard";
import { useCollectionStore } from "@/stores/collectionStore";
import { usePlayerStore } from "@/stores/playerStore";

export function FavoritesPage() {
  const favorites = useCollectionStore((state) => state.favorites);
  const ready = useCollectionStore((state) => state.ready);
  const { setPlaylist, setCurrentSound } = usePlayerStore();

  const favoriteSamples = samples.filter((sample) => favorites.includes(sample.id));

  const playAll = () => {
    if (favoriteSamples.length === 0) return;
    setPlaylist(favoriteSamples);
    setCurrentSound(favoriteSamples[0]);
  };

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.16em] text-[#1d4ed8]">收藏</p>
          <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.03em] md:text-[34px]">我的收藏</h1>
          <p className="mt-1 text-[13px] text-[#74747d]">登录后收藏会同步到账号，换设备也能找回。</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-[#74747d]">
            共 <b className="text-[#161618]">{favoriteSamples.length}</b> 条
          </span>
          <button
            onClick={playAll}
            disabled={favoriteSamples.length === 0}
            className="btn btn-coral !h-8 !rounded-[6px] !px-3 !text-[12px] disabled:opacity-40"
          >
            <Play className="size-3" fill="currentColor" />
            播放收藏
          </button>
        </div>
      </div>

      {!ready ? (
        <div className="mt-3 rounded-[10px] border border-[#e6e6ea] bg-white py-16 text-center text-[13px] text-[#74747d]">
          正在读取收藏…
        </div>
      ) : favoriteSamples.length > 0 ? (
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
          {favoriteSamples.map((sample) => (
            <SpliceSoundCard key={sample.id} sample={sample} playlist={favoriteSamples} />
          ))}
        </div>
      ) : (
        <div className="mt-3 rounded-[10px] border border-dashed border-[#e0e0e5] bg-white py-16 text-center">
          <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#eef3ff] text-[#1d4ed8]">
            <Heart className="size-4" />
          </span>
          <p className="mt-3 text-[15px] font-semibold text-[#161618]">还没有收藏任何采样</p>
          <p className="mt-1 text-[12px] text-[#74747d]">在采样卡片或播放器上点一下心形，就会出现在这里。</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/sounds" className="btn btn-coral !h-8 !rounded-[6px] !px-3 !text-[12px]">
              去采样库逛逛
            </Link>
            <Link href="/pricing" className="btn btn-line !h-8 !rounded-[6px] !px-3 !text-[12px]">
              查看订阅方案
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

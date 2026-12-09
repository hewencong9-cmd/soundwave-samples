"use client";

import Image from "next/image";
import { Download, Heart, Lock, Pause, Play } from "lucide-react";
import { toEnglishGenre } from "@/lib/genres";
import { useCollectionStore } from "@/stores/collectionStore";
import { useDownloadGate } from "@/stores/downloadStore";
import { downloadSample } from "@/lib/download";
import { openDownloadUrl } from "@/lib/download-client";
import { useMembershipStore } from "@/stores/membershipStore";
import { useQuotaStore } from "@/stores/quotaStore";
import { usePlayerStore } from "@/stores/playerStore";
import type { Sample } from "@/lib/data";
import type { Sound } from "@/stores/playerStore";

interface SoundCardProps {
  sample: Sample;
  playlist?: Sound[];
  rank?: number;
}

export function SoundCard({ sample, playlist, rank }: SoundCardProps) {
  const { currentSound, isPlaying, setCurrentSound, setPlaylist, setIsPlaying } = usePlayerStore();
  const favorites = useCollectionStore((state) => state.favorites);
  const toggleFavorite = useCollectionStore((state) => state.toggleFavorite);
  const openDownloadGate = useDownloadGate((state) => state.open);
  const isMember = useMembershipStore((state) => state.member);
  const quota = useQuotaStore((state) => state.snapshot);

  const isActive = currentSound?.id === sample.id;
  const isActivePlaying = isActive && isPlaying;
  const liked = favorites.includes(sample.id);
  const isFree = Boolean(sample.free || sample.uploaded);
  const owned = Boolean(quota?.downloaded.includes(sample.id));
  const canDownload = isFree || owned || isMember;

  const handleDownload = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (!canDownload) {
      openDownloadGate(sample);
      return;
    }
    const result = await downloadSample(sample);
    if (result.ok && result.url) {
      useQuotaStore.getState().apply(result.snapshot);
      openDownloadUrl(result.url);
      return;
    }
    useQuotaStore.getState().apply(result.snapshot);
    openDownloadGate(sample);
  };

  const handlePlay = () => {
    if (isActive) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist(playlist && playlist.length > 0 ? playlist : [sample]);
    setCurrentSound(sample);
  };

  return (
    <article
      onClick={handlePlay}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          handlePlay();
        }
      }}
      tabIndex={0}
      role="button"
      aria-label={`试听 ${sample.title}`}
      className="group relative aspect-[4/3.2] cursor-pointer overflow-hidden rounded-[14px] border border-black/5 bg-subtle"
    >
      <Image
        src={sample.imageUrl ?? "/assets/cover-lofi.jpg"}
        alt={sample.title}
        fill
        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 30vw"
        className="object-cover transition duration-500 group-hover:scale-[1.03]"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/80" />

      <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
        {rank ? (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-black/45 text-[12px] font-semibold text-white">
            {rank}
          </span>
        ) : null}
        <span className="rounded-full bg-card/90 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
          {sample.type}
        </span>
        {sample.uploaded ? (
          <span className="rounded-full bg-coral px-2 py-0.5 text-[11px] font-semibold text-white">我的上传</span>
        ) : (
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              sample.free ? "bg-accent-soft text-accent-ink" : "bg-coral-soft text-accent-ink"
            }`}
          >
            {sample.free ? "免费" : "会员"}
          </span>
        )}
      </div>

      <span className="absolute right-2.5 top-2.5 rounded-full bg-card/90 px-2 py-1 text-[11px] font-semibold text-ink-soft">
        每分钟 {sample.bpm} 拍</span>

      <span
        className={`absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-card text-ink shadow-lg transition-opacity sm:opacity-0 sm:group-hover:opacity-100 ${
          isActivePlaying ? "opacity-100" : ""
        }`}
      >
        {isActivePlaying ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
      </span>

      <div className="absolute inset-x-3 bottom-2.5 text-white">
        <h3 className={`truncate text-[18px] font-semibold leading-tight ${isActive ? "text-accent-ink-soft" : ""}`}>
          {sample.title}
        </h3>
        <p className="mt-0.5 truncate text-[12px] text-white/75">
          {sample.pack} · {toEnglishGenre(sample.genre) || "—"} · {sample.key}
        </p>
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/25 pt-1.5 text-[12px] text-white/90">
          <div className="flex items-center gap-3">
            <span>{sample.free ? "免费" : "会员"}</span>
            <span>下载 {sample.downloads}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleDownload}
              aria-label={canDownload ? "下载采样" : "订阅后下载"}
              className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                canDownload ? "bg-white/20 text-white hover:bg-white/35" : "bg-white/20 text-white/75 hover:bg-white/35"
              }`}
            >
              {canDownload ? <Download className="size-3" /> : <Lock className="size-3" />}
            </button>
            <button
              onClick={(event) => {
                event.stopPropagation();
                toggleFavorite(sample.id);
              }}
              aria-label={liked ? "取消收藏" : "收藏采样"}
              aria-pressed={liked}
              className={`flex h-6 w-6 items-center justify-center rounded-full transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/70 ${
                liked ? "bg-pink text-white" : "bg-white/20 text-[#e4e4e7] hover:bg-white/35"
              }`}
            >
              <Heart className="size-3" fill={liked ? "currentColor" : "none"} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

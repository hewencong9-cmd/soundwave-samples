"use client";

import { Download, Heart, Lock, Pause, Play } from "lucide-react";
import type { Sample } from "@/lib/data";
import type { Sound } from "@/stores/playerStore";
import { toEnglishGenre } from "@/lib/genres";
import { CoverImage } from "@/components/CoverImage";
import { usePlayerStore } from "@/stores/playerStore";
import { useCollectionStore } from "@/stores/collectionStore";
import { useDownloadGate } from "@/stores/downloadStore";
import { useMembershipStore } from "@/stores/membershipStore";
import { useQuotaStore } from "@/stores/quotaStore";
import { downloadSample } from "@/lib/download";
import { openDownloadUrl } from "@/lib/download-client";

interface SpliceSoundCardProps {
  sample: Sample;
  playlist?: Sound[];
}

export function SpliceSoundCard({ sample, playlist }: SpliceSoundCardProps) {
  const { currentSound, isPlaying, setCurrentSound, setPlaylist, setIsPlaying } = usePlayerStore();
  const favorites = useCollectionStore((state) => state.favorites);
  const toggleFavorite = useCollectionStore((state) => state.toggleFavorite);
  const openDownloadGate = useDownloadGate((state) => state.open);
  const isMember = useMembershipStore((state) => state.member);
  const quota = useQuotaStore((state) => state.snapshot);

  const active = currentSound?.id === sample.id;
  const playing = active && isPlaying;
  const liked = favorites.includes(sample.id);
  const isFree = Boolean(sample.free || sample.uploaded);
  const owned = Boolean(quota?.downloaded.includes(sample.id));
  const canDownload = isFree || owned || isMember;

  const play = () => {
    if (active) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist(playlist && playlist.length > 0 ? playlist : [sample]);
    setCurrentSound(sample);
  };

  const download = async (event: React.MouseEvent) => {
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

  return (
    <article
      onClick={play}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          play();
        }
      }}
      tabIndex={0}
      role="button"
      aria-label={`试听 ${sample.title}`}
      className={`group cursor-pointer overflow-hidden rounded-[10px] border bg-card shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-all hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(16,24,40,0.12)] ${
        active ? "border-accent-ink/60" : "border-line hover:border-line-hover"
      }`}
    >
      <div className="relative aspect-square overflow-hidden bg-subtle">
        <CoverImage
          src={sample.imageUrl ?? "/assets/cover-lofi.jpg"}
          alt={sample.title}
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
          className="object-cover transition duration-500 group-hover:scale-[1.03]"
          iconClassName="size-10"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/65" />

        <div className="absolute left-2 top-2 flex items-center gap-1">
          <span
            className={`rounded-[6px] px-1.5 py-0.5 text-[10px] font-bold ${
              sample.free ? "bg-accent text-white" : "bg-card/90 text-soft backdrop-blur"
            }`}
          >
            {sample.free ? "免费" : "会员"}
          </span>
          {sample.uploaded && <span className="rounded-[6px] bg-accent px-1.5 py-0.5 text-[10px] font-bold text-white">我的上传</span>}
        </div>

        <span className="absolute right-2 top-2 rounded-[6px] bg-black/45 px-1.5 py-0.5 text-[10px] text-white/80 backdrop-blur">
          {sample.bpm} BPM</span>

        <span
          className={`absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-accent text-white shadow-lg transition-opacity ${
            playing ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
          }`}
        >
          {playing ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
        </span>

        <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-2.5">
          <div className="min-w-0">
            <h3 className="truncate text-[14px] font-semibold text-white">{sample.title}</h3>
            <p className="mt-0.5 truncate text-[11px] text-white/60">{sample.pack}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={download}
              aria-label={canDownload ? "下载采样" : "订阅后下载"}
              className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-black/45 text-white/85 backdrop-blur transition-colors hover:bg-accent hover:text-white"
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
              className={`flex h-6 w-6 items-center justify-center rounded-[6px] backdrop-blur transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/70 ${
                liked ? "bg-pink text-white" : "bg-black/45 text-[#e4e4e7] hover:bg-white/20"
              }`}
            >
              <Heart className="size-3" fill={liked ? "currentColor" : "none"} />
            </button>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
        <div className="min-w-0">
          <p className="truncate text-[12px] font-medium text-soft">
            {toEnglishGenre(sample.genre) || "—"} <span className="mx-1 text-mid">·</span> {sample.key}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted">
            {sample.type} · 下载 {sample.downloads}
          </p>
        </div>
        <span className="shrink-0 text-[11px] font-semibold text-muted">{sample.free ? "免费" : "会员"}</span>
      </div>
    </article>
  );
}

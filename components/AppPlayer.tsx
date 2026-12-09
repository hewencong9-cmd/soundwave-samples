"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Heart, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { CoverImage } from "@/components/CoverImage";
import { usePlayerStore } from "@/stores/playerStore";
import { useCollectionStore } from "@/stores/collectionStore";

function formatTime(seconds: number): string {
  if (!seconds || Number.isNaN(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function parseLength(length: string): number {
  const parts = length.split(":");
  if (parts.length === 2) return Number.parseInt(parts[0], 10) * 60 + Number.parseInt(parts[1], 10);
  return 0;
}

export function AppPlayer() {
  const {
    currentSound,
    isPlaying,
    setIsPlaying,
    playNext,
    playPrevious,
    volume,
    setVolume,
    currentTime,
    setCurrentTime,
    duration,
    setDuration,
    seekTo,
    isShuffle,
    toggleShuffle,
    repeatMode,
    toggleRepeat,
  } = usePlayerStore();

  const favorites = useCollectionStore((state) => state.favorites);
  const toggleFavorite = useCollectionStore((state) => state.toggleFavorite);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const volumeRef = useRef<HTMLDivElement | null>(null);
  const isSeekingRef = useRef(false);
  const prevSoundIdRef = useRef<string | null>(null);
  const lastVolumeRef = useRef(volume > 0 ? volume : 0.7);
  const [isVolumeDragging, setIsVolumeDragging] = useState(false);

  useEffect(() => {
    if (volume > 0) lastVolumeRef.current = volume;
  }, [volume]);

  const handleTimeUpdate = useCallback(() => {
    if (audioRef.current && !isSeekingRef.current) setCurrentTime(audioRef.current.currentTime);
  }, [setCurrentTime]);

  const handleLoadedMetadata = useCallback(() => {
    if (audioRef.current) setDuration(audioRef.current.duration);
  }, [setDuration]);

  const handlePlay = useCallback(() => setIsPlaying(true), [setIsPlaying]);
  const handlePause = useCallback(() => setIsPlaying(false), [setIsPlaying]);

  const handleEnded = useCallback(() => {
    const { repeatMode: mode } = usePlayerStore.getState();
    if (mode === "one") {
      const audio = audioRef.current;
      if (audio) {
        audio.currentTime = 0;
        void audio.play();
      }
      return;
    }
    playNext();
  }, [playNext]);

  const initAudio = useCallback(
    (url: string) => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current.removeEventListener("ended", handleEnded);
        audioRef.current.removeEventListener("timeupdate", handleTimeUpdate);
        audioRef.current.removeEventListener("loadedmetadata", handleLoadedMetadata);
        audioRef.current.removeEventListener("play", handlePlay);
        audioRef.current.removeEventListener("pause", handlePause);
      }

      audioRef.current = new Audio(url);
      audioRef.current.volume = volume;
      audioRef.current.preload = "metadata";
      audioRef.current.addEventListener("ended", handleEnded);
      audioRef.current.addEventListener("timeupdate", handleTimeUpdate);
      audioRef.current.addEventListener("loadedmetadata", handleLoadedMetadata);
      audioRef.current.addEventListener("play", handlePlay);
      audioRef.current.addEventListener("pause", handlePause);
      audioRef.current.load();
    },
    [volume, handleEnded, handleTimeUpdate, handleLoadedMetadata, handlePlay, handlePause]
  );

  useEffect(() => {
    if (!currentSound) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeEventListener("ended", handleEnded);
        audioRef.current.removeEventListener("timeupdate", handleTimeUpdate);
        audioRef.current.removeEventListener("loadedmetadata", handleLoadedMetadata);
        audioRef.current.removeEventListener("play", handlePlay);
        audioRef.current.removeEventListener("pause", handlePause);
        audioRef.current = null;
      }
      prevSoundIdRef.current = null;
      return;
    }

    if (prevSoundIdRef.current !== currentSound.id) {
      initAudio(currentSound.audioUrl);
      prevSoundIdRef.current = currentSound.id;
    }

    if (isPlaying && audioRef.current) {
      audioRef.current.play().catch(() => setIsPlaying(false));
    }
  }, [currentSound, isPlaying, initAudio, setIsPlaying, handleEnded, handleTimeUpdate, handleLoadedMetadata, handlePlay, handlePause]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    if (!audioRef.current) return;
    if (isPlaying) audioRef.current.play().catch(() => setIsPlaying(false));
    else audioRef.current.pause();
  }, [isPlaying, setIsPlaying]);

  const seekFromClientX = (clientX: number) => {
    if (!progressRef.current || !duration) return;
    const rect = progressRef.current.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextTime = percent * duration;
    seekTo(nextTime);
    if (audioRef.current) audioRef.current.currentTime = nextTime;
  };

  const handleProgressPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    isSeekingRef.current = true;
    seekFromClientX(event.clientX);
    target.setPointerCapture(event.pointerId);
    const onMove = (moveEvent: PointerEvent) => seekFromClientX(moveEvent.clientX);
    const onUp = (upEvent: PointerEvent) => {
      seekFromClientX(upEvent.clientX);
      isSeekingRef.current = false;
      target.releasePointerCapture(upEvent.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
  };

  const volumePercent = Math.round(volume * 100);
  const isMuted = volume === 0;
  const bubbleLeft = Math.min(92, Math.max(8, volumePercent));

  const setVolumeFromClientX = (clientX: number) => {
    const el = volumeRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return;
    setVolume(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)));
  };

  const handleVolumePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    setIsVolumeDragging(true);
    target.focus();
    setVolumeFromClientX(event.clientX);
    target.setPointerCapture(event.pointerId);
    const onMove = (moveEvent: PointerEvent) => setVolumeFromClientX(moveEvent.clientX);
    const onUp = (upEvent: PointerEvent) => {
      setVolumeFromClientX(upEvent.clientX);
      setIsVolumeDragging(false);
      if (target.hasPointerCapture(upEvent.pointerId)) target.releasePointerCapture(upEvent.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  const handleVolumeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 0.05;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        next = volume + step;
        break;
      case "ArrowLeft":
      case "ArrowDown":
        next = volume - step;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    setVolume(Math.round(Math.max(0, Math.min(1, next)) * 100) / 100);
  };

  const toggleMute = () => {
    setVolume(isMuted ? lastVolumeRef.current : 0);
  };

  const progressPercent = duration ? (currentTime / duration) * 100 : 0;
  const liked = currentSound ? favorites.includes(currentSound.id) : false;

  if (!currentSound) return null;

  return (
    <div
      className="fixed inset-x-0 bottom-[56px] z-50 px-3 pb-2 lg:bottom-0 lg:left-[236px] lg:px-6 lg:pb-3"
      aria-label="试听播放器"
    >
      <div className="mx-auto flex h-[64px] max-w-[1280px] items-center gap-3 rounded-2xl border border-line bg-card px-3 shadow-[0_12px_40px_rgba(20,20,16,0.14)] md:h-[76px] md:gap-5 md:px-4">
        <div className="flex w-auto min-w-0 flex-1 items-center gap-2.5 sm:w-40 sm:flex-none md:w-60">
          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-[10px] bg-paper">
            <CoverImage src={currentSound.imageUrl ?? "/assets/cover-lofi.jpg"} alt={currentSound.title} iconClassName="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold leading-tight">{currentSound.title}</p>
            <p className="mt-0.5 truncate text-[13px] text-muted">{currentSound.pack}</p>
          </div>
          <button
            onClick={() => toggleFavorite(currentSound.id)}
            aria-pressed={liked}
            className={`hidden shrink-0 rounded-full p-1 transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/60 sm:block ${
              liked ? "text-pink" : "text-muted hover:text-ink"
            }`}
            aria-label={liked ? "取消收藏" : "收藏"}
          >
            <Heart className="size-4" fill={liked ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
          <div className="flex items-center justify-center gap-3 md:gap-4">
            <button
              onClick={toggleShuffle}
              className={`hidden transition-colors sm:block ${isShuffle ? "text-accent-ink" : "text-muted hover:text-ink"}`}
              aria-label="随机播放"
            >
              <Shuffle className="size-4" />
            </button>
            <button onClick={playPrevious} className="text-ink-soft transition-colors hover:text-ink" aria-label="上一首">
              <SkipBack className="size-4" fill="currentColor" />
            </button>
            <button
              onClick={() => setIsPlaying(!isPlaying)}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-coral text-white transition-colors hover:bg-coral-dark"
              aria-label={isPlaying ? "暂停" : "播放"}
            >
              {isPlaying ? <Pause className="size-4" fill="currentColor" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
            </button>
            <button onClick={playNext} className="text-ink-soft transition-colors hover:text-ink" aria-label="下一首">
              <SkipForward className="size-4" fill="currentColor" />
            </button>
            <button
              onClick={toggleRepeat}
              className={`hidden transition-colors sm:block ${repeatMode !== "off" ? "text-accent-ink" : "text-muted hover:text-ink"}`}
              aria-label={repeatMode === "one" ? "单曲循环" : repeatMode === "all" ? "列表循环" : "关闭循环"}
            >
              {repeatMode === "one" ? <Repeat1 className="size-4" /> : <Repeat className="size-4" />}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden w-8 text-right font-mono text-[12px] text-muted sm:block">{formatTime(currentTime)}</span>
            <div
              ref={progressRef}
              onPointerDown={handleProgressPointerDown}
              role="slider"
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration || 0)}
              aria-valuenow={Math.round(currentTime)}
              className="group relative h-[3px] flex-1 cursor-pointer touch-none rounded-full bg-line"
            >
              <div className="absolute inset-y-0 left-0 rounded-full bg-coral" style={{ width: `${progressPercent}%` }} />
              <div
                className="absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-coral opacity-0 transition-opacity group-hover:opacity-100"
                style={{ left: `calc(${progressPercent}% - 5px)` }}
              />
            </div>
            <span className="hidden w-8 font-mono text-[12px] text-muted sm:block">
              {formatTime(duration || parseLength(currentSound.length))}
            </span>
          </div>
        </div>

        <div className="hidden w-24 shrink-0 items-center gap-2 sm:flex lg:w-28">
          <button
            onClick={toggleMute}
            className="shrink-0 text-muted transition-colors hover:text-ink"
            aria-label={isMuted ? "取消静音" : "静音"}
            aria-pressed={isMuted}
          >
            {isMuted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </button>
          <div className="relative flex h-9 flex-1 items-center">
            <div
              ref={volumeRef}
              role="slider"
              tabIndex={0}
              aria-label="音量"
              aria-orientation="horizontal"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={volumePercent}
              aria-valuetext={`${volumePercent}%`}
              onPointerDown={handleVolumePointerDown}
              onKeyDown={handleVolumeKeyDown}
              className="group relative flex h-9 w-full cursor-pointer touch-none items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <div className="relative h-1 w-full rounded-full bg-line">
                <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${volumePercent}%` }} />
                <div
                  className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_0_2px_var(--card)] transition-transform duration-150 ${
                    isVolumeDragging ? "scale-125" : "group-hover:scale-125"
                  }`}
                  style={{ left: `${volumePercent}%` }}
                />
              </div>
              <div
                aria-hidden
                className={`pointer-events-none absolute -top-6 -translate-x-1/2 rounded-md bg-solid px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-on-solid shadow-sm transition-opacity duration-200 ${
                  isVolumeDragging ? "opacity-100" : "opacity-0"
                }`}
                style={{ left: `${bubbleLeft}%` }}
              >
                {volumePercent}%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

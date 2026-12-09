"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Heart, Pause, Play } from "lucide-react";
import { samples as baseSamples, type Sample } from "@/lib/data";
import { bpmWithUnit, summarizePackBpm } from "@/lib/bpm";
import { resolvePackCover } from "@/lib/pack-cover";
import { usePackPreviewAvailability } from "@/lib/use-pack-preview";
import { CoverImage } from "@/components/CoverImage";
import { UNCLASSIFIED } from "@/lib/instruments";
import { toEnglishGenre } from "@/lib/genres";
import { useCollectionStore } from "@/stores/collectionStore";
import { usePlayerStore } from "@/stores/playerStore";

type TabKey = "all" | "packs" | "samples";

interface PackGroup {
  title: string;
  list: Sample[];
  cover: string;
  genre: string;
  /** 包级 BPM 展示：单值 / 范围 / 多速度 */
  bpm: string;
  count: number;
  /** 包预览音频地址；为空表示该包没有试听 */
  previewUrl: string;
}

function durationText(value: string): string {
  return !value || value === "0:00" ? "—" : value;
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="rounded-[10px] border border-dashed border-line-strong bg-card py-12 text-center">
      <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-pink-soft text-pink">
        <Heart className="size-4" fill="currentColor" />
      </span>
      <p className="mt-3 text-[14px] font-semibold text-ink">{title}</p>
      <p className="mt-1 text-[12px] text-muted">{hint}</p>
      <Link href="/sounds" className="btn btn-coral mt-4 !h-8 !rounded-[6px] !px-3 !text-[12px]">
        去采样库逛逛
      </Link>
    </div>
  );
}

function SectionTitle({ label, count }: { label: string; count: number }) {
  return (
    <div className="mb-2 flex items-baseline gap-2">
      <h2 className="text-[15px] font-bold tracking-[-0.02em] text-ink">{label}</h2>
      <span className="text-[11px] text-faint">{count}</span>
    </div>
  );
}

export function FavoritesPage() {
  const favorites = useCollectionStore((state) => state.favorites);
  const packFavorites = useCollectionStore((state) => state.packFavorites);
  const toggleFavorite = useCollectionStore((state) => state.toggleFavorite);
  const togglePackFavorite = useCollectionStore((state) => state.togglePackFavorite);
  const pruneMissing = useCollectionStore((state) => state.pruneMissing);
  const ready = useCollectionStore((state) => state.ready);
  const { currentSound, isPlaying, setPlaylist, setCurrentSound, setIsPlaying } = usePlayerStore();

  const [imported, setImported] = useState<Sample[]>([]);
  const [samplesReady, setSamplesReady] = useState(false);
  const [catalogReady, setCatalogReady] = useState(false);
  const [tab, setTab] = useState<TabKey>("all");

  useEffect(() => {
    let active = true;
    fetch("/api/samples", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { samples?: Sample[] } | null) => {
        if (!active || !payload || !Array.isArray(payload.samples)) return;
        setImported(payload.samples);
        setCatalogReady(true);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setSamplesReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const allSamples = useMemo(() => [...imported, ...baseSamples], [imported]);

  // 已删除的采样/采样包不再显示，同时清掉收藏里的失效引用
  useEffect(() => {
    if (!catalogReady || !ready) return;
    pruneMissing(
      new Set(allSamples.map((sample) => sample.id)),
      new Set(allSamples.map((sample) => sample.pack))
    );
  }, [catalogReady, ready, allSamples, favorites, packFavorites, pruneMissing]);
  const favoriteSamples = useMemo(
    () => allSamples.filter((sample) => favorites.includes(sample.id)),
    [allSamples, favorites]
  );

  const packGroups = useMemo<PackGroup[]>(() => {
    const byPack = new Map<string, Sample[]>();
    for (const sample of allSamples) {
      const list = byPack.get(sample.pack) ?? [];
      list.push(sample);
      byPack.set(sample.pack, list);
    }
    return packFavorites
      .map((pack) => {
        const list = byPack.get(pack);
        if (!list || list.length === 0) return null;
        const first = list[0];
        return {
          title: pack,
          list,
          cover: resolvePackCover(list),
          genre: toEnglishGenre(first.genre),
          bpm: summarizePackBpm(list),
          count: list.length,
          previewUrl: list.find((item) => Boolean(item.packPreviewUrl))?.packPreviewUrl ?? "",
        };
      })
      .filter((item): item is PackGroup => item !== null);
  }, [allSamples, packFavorites]);

  const packCount = packGroups.length;
  const sampleCount = favoriteSamples.length;
  const loading = !ready || !samplesReady;

  const playAllSamples = () => {
    if (favoriteSamples.length === 0) return;
    setPlaylist(favoriteSamples);
    setCurrentSound(favoriteSamples[0]);
  };

  const playSample = (sample: Sample) => {
    if (currentSound?.id === sample.id) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist(favoriteSamples.length > 0 ? favoriteSamples : [sample]);
    setCurrentSound(sample);
  };

  const previewUrls = useMemo(
    () => packGroups.map((group) => group.previewUrl).filter((url): url is string => Boolean(url)),
    [packGroups],
  );
  const previewAvailable = usePackPreviewAvailability(previewUrls);

  const previewIdOf = (group: PackGroup) => `pack-preview-${group.title}`;
  const canPreviewPack = (group: PackGroup) =>
    Boolean(group.previewUrl && previewAvailable[group.previewUrl]);
  const isPreviewPlaying = (group: PackGroup) =>
    Boolean(isPlaying && currentSound?.id === previewIdOf(group));

  // 没有可播的包预览音频时不提供整包试听，避免用包内采样冒充
  const togglePackPreview = (group: PackGroup) => {
    if (!canPreviewPack(group)) return;
    const id = previewIdOf(group);
    if (currentSound?.id === id) {
      setIsPlaying(!isPlaying);
      return;
    }
    const base = group.list[0];
    if (!base) return;
    const preview: Sample = { ...base, id, title: `${group.title} · 包预览`, audioUrl: group.previewUrl };
    setPlaylist([preview]);
    setCurrentSound(preview);
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: "all", label: "全部" },
    { key: "packs", label: `采样包 · ${packCount}` },
    { key: "samples", label: `采样 · ${sampleCount}` },
  ];

  const packSection =
    packCount > 0 ? (
      <div className="grid gap-3 lg:grid-cols-2">
        {packGroups.map((group) => {
          const canPreview = canPreviewPack(group);
          const playing = canPreview && isPreviewPlaying(group);
          return (
            <div
              key={group.title}
              className={`flex items-center gap-3 rounded-[10px] border bg-card p-3 transition-colors ${
                playing ? "border-pink/45" : "border-line hover:border-line-hover"
              }`}
            >
              <Link
                href={`/sounds?pack=${encodeURIComponent(group.title)}`}
                className="relative h-[84px] w-[84px] shrink-0 overflow-hidden rounded-[8px] bg-active"
              >
                <CoverImage
                  src={group.cover}
                  alt={`${group.title} 采样包`}
                  sizes="84px"
                  className="object-cover"
                  iconClassName="size-7"
                />
              </Link>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/sounds?pack=${encodeURIComponent(group.title)}`}
                  className="block truncate text-[14px] font-semibold text-ink hover:text-accent-ink"
                  title={group.title}
                >
                  {group.title}
                </Link>
                <p className="mt-0.5 truncate text-[11px] text-muted">
                  {group.count} 段 · {group.genre} · {group.bpm ? bpmWithUnit(group.bpm, "BPM") : "—"}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  {canPreview && (
                    <button
                      type="button"
                      onClick={() => togglePackPreview(group)}
                      className="flex h-7 items-center gap-1 rounded-[5px] border border-line-strong px-2 text-[11px] font-semibold text-soft transition-colors hover:border-accent hover:text-accent-ink"
                    >
                      {playing ? <Pause className="size-3" fill="currentColor" /> : <Play className="size-3" fill="currentColor" />}
                      {playing ? "暂停试听" : "试听整包"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => togglePackFavorite(group.title)}
                    aria-label="取消收藏采样包"
                    aria-pressed="true"
                    className="flex h-7 w-7 items-center justify-center rounded-[5px] text-pink transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/60"
                  >
                    <Heart className="size-4" fill="currentColor" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    ) : null;

  const sampleSection =
    sampleCount > 0 ? (
      <div className="overflow-hidden rounded-[10px] border border-line bg-card">
        {favoriteSamples.map((sample, index) => {
          const active = currentSound?.id === sample.id;
          const playing = Boolean(active && isPlaying);
          return (
            <div
              key={sample.id}
              className={`flex items-center gap-3 px-3 py-2.5 ${index > 0 ? "border-t border-line-soft" : ""}`}
            >
              <button
                type="button"
                onClick={() => playSample(sample)}
                aria-label={playing ? "暂停采样" : "试听采样"}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-subtle text-ink transition-colors hover:bg-accent-soft hover:text-accent-ink"
              >
                {playing ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="ml-0.5 size-3.5" fill="currentColor" />}
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-ink" title={sample.title}>
                  {sample.title}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted">
                  <span
                    className={`rounded-[4px] px-1.5 py-0.5 font-semibold ${
                      !sample.instrument || sample.instrument === UNCLASSIFIED
                        ? "bg-subtle text-faint"
                        : "bg-accent-soft text-accent-ink"
                    }`}
                  >
                    {sample.instrument || UNCLASSIFIED}
                  </span>
                  <span className="truncate">{sample.pack}</span>
                  <span>{durationText(sample.length)}</span>
                  <span>{sample.bpm || "—"} BPM</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleFavorite(sample.id)}
                aria-label="取消收藏采样"
                aria-pressed="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-pink transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/60"
              >
                <Heart className="size-4" fill="currentColor" />
              </button>
            </div>
          );
        })}
      </div>
    ) : null;

  const showPackSection = tab === "all" || tab === "packs";
  const showSampleSection = tab === "all" || tab === "samples";

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.16em] text-accent-ink">收藏</p>
          <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.03em] md:text-[34px]">我的收藏</h1>
          <p className="mt-1 text-[13px] text-muted">
            登录后单条采样收藏会同步到账号；采样包收藏保存在本机。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-muted">
            共 <b className="text-ink">{packCount}</b> 个采样包 · <b className="text-ink">{sampleCount}</b> 条采样
          </span>
          <button
            onClick={playAllSamples}
            disabled={sampleCount === 0}
            className="btn btn-coral !h-8 !rounded-[6px] !px-3 !text-[12px] disabled:opacity-40"
          >
            <Play className="size-3" fill="currentColor" />
            播放收藏采样
          </button>
        </div>
      </div>

      <div className="mt-4 inline-flex rounded-[8px] border border-line-strong bg-subtle-soft p-1">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            aria-pressed={tab === item.key}
            className={`rounded-[6px] px-3 py-1.5 text-[12px] font-semibold transition-colors ${
              tab === item.key ? "bg-card text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-muted hover:text-ink"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="mt-3 rounded-[10px] border border-line bg-card py-16 text-center text-[13px] text-muted">
          正在读取收藏…
        </div>
      ) : packCount === 0 && sampleCount === 0 ? (
        <div className="mt-3 rounded-[10px] border border-dashed border-line-strong bg-card py-16 text-center">
          <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-pink-soft text-pink">
            <Heart className="size-4" />
          </span>
          <p className="mt-3 text-[15px] font-semibold text-ink">还没有收藏任何内容</p>
          <p className="mt-1 text-[12px] text-muted">在采样包详情页收藏整包，或在采样卡片、播放器上收藏单条采样。</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/sounds" className="btn btn-coral !h-8 !rounded-[6px] !px-3 !text-[12px]">
              去采样库逛逛
            </Link>
            <Link href="/pricing" className="btn btn-line !h-8 !rounded-[6px] !px-3 !text-[12px]">
              查看订阅方案
            </Link>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-5">
          {showPackSection && (
            <section>
              <SectionTitle label="采样包" count={packCount} />
              {packCount > 0 ? packSection : <EmptyState title="还没有收藏采样包" hint="在采样包详情页点右上角心形，就能把整包收进来。" />}
            </section>
          )}
          {showSampleSection && (
            <section>
              <SectionTitle label="采样" count={sampleCount} />
              {sampleCount > 0 ? sampleSection : <EmptyState title="还没有收藏单条采样" hint="在采样卡片或播放器上点一下心形，单条采样会出现在这里。" />}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

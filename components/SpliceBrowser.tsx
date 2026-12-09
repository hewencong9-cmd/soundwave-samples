"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Pause, Play, Search, SlidersHorizontal, X } from "lucide-react";
import { genres as baseGenres, samples, type Sample } from "@/lib/data";
import { toEnglishGenre } from "@/lib/genres";
import { bpmWithUnit, summarizePackBpm } from "@/lib/bpm";
import { resolvePackCover } from "@/lib/pack-cover";
import { usePackPreviewAvailability } from "@/lib/use-pack-preview";
import { CoverImage } from "@/components/CoverImage";
import { SpliceSoundCard } from "@/components/SpliceSoundCard";
import { PackDetail } from "@/components/PackDetail";
import { useCollectionStore } from "@/stores/collectionStore";
import { usePlayerStore } from "@/stores/playerStore";

const sortOptions = [
  { value: "recommended", label: "编辑推荐" },
  { value: "downloads", label: "下载最多" },
  { value: "bpm", label: "速度从慢到快" },
] as const;

type SortValue = (typeof sortOptions)[number]["value"];

interface SpliceBrowserProps {
  /** 服务端直出的采样目录：首屏即为真实数据，避免刷新时先渲染回退封面再换图 */
  initialSamples?: Sample[];
  initialPack?: string | null;
  initialQuery?: string;
  initialSort?: SortValue;
}

const typeOptions = ["全部", "循环", "单次", "人声", "纹理"];
const EMPTY_SAMPLES: Sample[] = [];

function parseDownloads(value: string): number {
  const number = Number.parseFloat(value);
  return value.includes("万") ? number * 10000 : number;
}

function inGenre(sample: Sample, genre: string): boolean {
  if (genre === "全部") return true;
  if (toEnglishGenre(sample.genre) === genre) return true;
  if (genre === "Lo-Fi" && sample.pack === "深夜低保真") return true;
  if (genre === "Hip Hop" && sample.pack === "街头鼓组") return true;
  return false;
}

export function SpliceBrowser({
  initialSamples = EMPTY_SAMPLES,
  initialPack = null,
  initialQuery = "",
  initialSort,
}: SpliceBrowserProps) {
  const [query, setQuery] = useState(initialQuery);
  const [genre, setGenre] = useState("全部");
  const [type, setType] = useState("全部");
  const [access, setAccess] = useState("全部");
  const [maxBpm, setMaxBpm] = useState(200);
  const [sort, setSort] = useState<SortValue>(initialSort ?? "recommended");
  const [packFilter, setPackFilter] = useState<string | null>(initialPack);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const imported = initialSamples;
  const [notice, setNotice] = useState<string | null>(null);

  const { currentSound, isPlaying, setPlaylist, setCurrentSound, setIsPlaying } = usePlayerStore();
  const favorites = useCollectionStore((state) => state.favorites);
  const packFavorites = useCollectionStore((state) => state.packFavorites);
  const collectionReady = useCollectionStore((state) => state.ready);
  const pruneMissing = useCollectionStore((state) => state.pruneMissing);

  // 客户端跳转（搜索、排序）时同步服务端下发的参数；本地筛选状态不受影响
  useEffect(() => {
    setPackFilter(initialPack);
  }, [initialPack]);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (initialSort) setSort(initialSort);
  }, [initialSort]);

  // 删除采样包后回到采样库：展示删除数量，并把参数从地址栏清掉
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const deletedPack = params.get("deletedPack");
    const deletedSamples = params.get("deletedSamples");
    if (!deletedPack || deletedSamples === null) return;
    const deletedFiles = params.get("deletedFiles") ?? "0";
    const remainingFiles = params.get("remainingFiles") ?? "0";
    setNotice(
      `已删除采样包「${deletedPack}」：${deletedSamples} 条采样、${deletedFiles} 个云端文件。` +
        (Number(remainingFiles) > 0 ? `另有 ${remainingFiles} 个云端文件待清理，可稍后重试。` : ""),
    );
    params.delete("deletedPack");
    params.delete("deletedSamples");
    params.delete("deletedFiles");
    params.delete("remainingFiles");
    const query = params.toString();
    window.history.replaceState(null, "", `/sounds${query ? `?${query}` : ""}`);
  }, []);

  const allSamples = useMemo(() => [...imported, ...samples], [imported]);
  const previewUrls = useMemo(
    () => Array.from(new Set(allSamples.map((item) => item.packPreviewUrl).filter((url): url is string => Boolean(url)))),
    [allSamples],
  );

  // 用 Audio 预加载元数据验证预览地址；只有预检通过才渲染试听入口
  const previewAvailable = usePackPreviewAvailability(previewUrls);
  const packSamples = useMemo(
    () => (packFilter ? allSamples.filter((sample) => sample.pack === packFilter) : []),
    [allSamples, packFilter]
  );

  // 其他用户的收藏可能存在已删除的采样/采样包；目录已随首屏下发，收藏就绪后清理失效引用
  useEffect(() => {
    if (!collectionReady) return;
    pruneMissing(
      new Set(allSamples.map((sample) => sample.id)),
      new Set(allSamples.map((sample) => sample.pack))
    );
  }, [collectionReady, allSamples, favorites, packFavorites, pruneMissing]);

  const allGenres = useMemo(() => {
    const extra = allSamples.map((sample) => sample.genre);
    return Array.from(new Set([...baseGenres, ...extra]));
  }, [allSamples]);

  const genreCounts = useMemo(() => {
    const counts = new Map<string, number>();
    allGenres.forEach((item) => {
      if (item !== "全部") counts.set(item, allSamples.filter((sample) => inGenre(sample, item)).length);
    });
    return counts;
  }, [allGenres, allSamples]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const result = allSamples.filter((sample) => {
      const matchesGenre = inGenre(sample, genre);
      const matchesType = type === "全部" || sample.type === type;
      const matchesAccess = access === "全部" || (access === "免费" ? Boolean(sample.free) : !sample.free);
      const matchesBpm = sample.bpm <= maxBpm;
      const matchesPack = !packFilter || sample.pack === packFilter;
      const matchesQuery =
        !keyword ||
        [sample.title, sample.pack, sample.genre, ...sample.tags].join(" ").toLowerCase().includes(keyword);
      return matchesGenre && matchesType && matchesAccess && matchesBpm && matchesPack && matchesQuery;
    });

    return [...result].sort((a, b) => {
      if (sort === "downloads") return parseDownloads(b.downloads) - parseDownloads(a.downloads);
      if (sort === "bpm") return a.bpm - b.bpm;
      const uploadDiff = 0;
      if (uploadDiff !== 0) return uploadDiff;
      return Number(Boolean(b.featured)) - Number(Boolean(a.featured));
    });
  }, [allSamples, query, genre, type, access, maxBpm, sort, packFilter]);

  const hasFilters = query !== "" || genre !== "全部" || type !== "全部" || access !== "全部" || maxBpm !== 200 || packFilter !== null;
  const genreList = allGenres.filter((item) => item !== "全部" && (genreCounts.get(item) ?? 0) > 0);

  const resetFilters = () => {
    setQuery("");
    setGenre("全部");
    setType("全部");
    setAccess("全部");
    setMaxBpm(200);
    setPackFilter(null);
    if (window.location.search) window.history.replaceState(null, "", "/sounds");
  };

  const clearPackFilter = () => {
    setPackFilter(null);
    if (window.location.search) window.history.replaceState(null, "", "/sounds");
  };

  const playAll = () => {
    if (filtered.length === 0) return;
    setPlaylist(filtered);
    setCurrentSound(filtered[0]);
  };

  /** 按采样包归组：默认以包为卡片展示 */
  const packGroups = useMemo(() => {
    const map = new Map<string, Sample[]>();
    for (const sample of filtered) {
      const list = map.get(sample.pack) ?? [];
      list.push(sample);
      map.set(sample.pack, list);
    }
    return Array.from(map.entries()).map(([title, list]) => {
      const first = list[0];
      const freeCount = list.filter((item) => item.free).length;
      const previewSample = list.find((item) => Boolean(item.packPreviewUrl));
      return {
        title,
        list,
        // 统一以包自己的封面为准，缺失时才回退
        cover: resolvePackCover(list),
        genre: first.genre,
        bpm: summarizePackBpm(list),
        count: list.length,
        access: freeCount === 0 ? "会员" : freeCount === list.length ? "免费" : "含免费",
        previewUrl: previewSample?.packPreviewUrl ?? "",
        previewName: previewSample?.packPreviewName ?? "",
      };
    });
  }, [filtered]);

  const openPack = (title: string) => {
    setPackFilter(title);
    window.history.replaceState(null, "", `/sounds?pack=${encodeURIComponent(title)}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const isPackGroupPlaying = (pack: { title: string; list: Sample[] }) =>
    Boolean(
      isPlaying &&
        currentSound &&
        (pack.list.some((sample) => sample.id === currentSound.id) ||
          currentSound.id === `pack-preview-${pack.title}`),
    );

  const previewSoundOf = (pack: { title: string; list: Sample[]; previewUrl: string }) => {
    if (!pack.previewUrl || pack.list.length === 0) return null;
    return {
      ...pack.list[0],
      id: `pack-preview-${pack.title}`,
      title: `${pack.title} · 包预览`,
      audioUrl: pack.previewUrl,
    } satisfies Sample;
  };

  const togglePackPreview = (pack: { title: string; list: Sample[]; previewUrl: string }) => {
    const preview = previewSoundOf(pack);
    if (!preview) return;
    if (currentSound?.id === preview.id) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist([preview]);
    setCurrentSound(preview);
  };

  if (packFilter) {
    return <PackDetail title={packFilter} samples={packSamples} onBack={clearPackFilter} />;
  }

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7">
      {notice && (
        <div
          role="status"
          className="mb-3 flex items-center justify-between gap-3 rounded-[8px] border border-success-line bg-success-soft px-3 py-2 text-[12px] text-success-ink"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="关闭提示"
            className="flex size-6 shrink-0 items-center justify-center rounded-[4px] hover:bg-card/60"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.16em] text-accent-ink">采样库</p>
          <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.03em] md:text-[34px]">浏览采样</h1>
          <p className="mt-1 text-[13px] text-muted">按风格、类型和速度找到下一段声音。点击封面即可试听。</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-muted">
            共 <b className="text-ink">{allSamples.length}</b> 段采样 · <b className="text-ink">{allSamples.filter((sample) => sample.free).length}</b> 段免费</span>
          <button onClick={playAll} className="btn btn-coral !h-8 !rounded-[6px] !px-3 !text-[12px]">
            <Play className="size-3" fill="currentColor" />
            播放全部
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-10 min-w-[220px] flex-1 items-center gap-2 rounded-[6px] border border-line-strong bg-card px-3 transition-colors focus-within:border-accent-ink/60">
            <Search className="size-4 shrink-0 text-faint" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索采样、采样包或风格…"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint"
            />
            {query && (
              <button onClick={() => setQuery("")} aria-label="清空搜索" className="text-faint hover:text-ink">
                <X className="size-4" />
              </button>
            )}
          </div>

          <button
            onClick={() => setFiltersOpen((open) => !open)}
            className={`flex h-10 items-center gap-1.5 rounded-[6px] border px-3 text-[13px] font-semibold transition-colors ${
              filtersOpen || hasFilters
                ? "border-accent-ink/45 bg-accent-soft text-accent-ink"
                : "border-line-strong bg-card text-mid hover:border-line-hover"
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            筛选            {hasFilters && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
          </button>

          <label className="flex h-10 items-center gap-1.5 rounded-[6px] border border-line-strong bg-card px-3">
            <span className="text-[12px] text-faint">排序</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as SortValue)}
              className="cursor-pointer bg-transparent text-[13px] text-soft outline-none"
            >
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value} className="bg-card">
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown className="size-3 text-faint" />
          </label>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 hide-scrollbar">
          {["全部", "免费", "会员"].map((item) => (
            <button
              key={item}
              onClick={() => setAccess(item)}
              className={`shrink-0 rounded-[6px] px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                access === item ? "bg-accent text-white" : "bg-card text-mid hover:text-ink"
              }`}
            >
              {item}
            </button>
          ))}
          <span className="mx-1 h-4 w-px shrink-0 bg-subtle-2" />
          {typeOptions.map((item) => (
            <button
              key={item}
              onClick={() => setType(item)}
              className={`shrink-0 rounded-[6px] px-2.5 py-1.5 text-[12px] transition-colors ${
                type === item ? "bg-active text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-b border-line-strong pb-0 hide-scrollbar">
          <button
            onClick={() => setGenre("全部")}
            className={`shrink-0 border-b-2 px-3 py-2 text-[13px] font-semibold transition-colors ${
              genre === "全部" ? "border-accent-ink text-ink" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            全部
            <span className="ml-1 text-[11px] text-faint">{allSamples.length}</span>
          </button>
          {genreList.map((item) => (
            <button
              key={item}
              onClick={() => setGenre(item)}
              className={`shrink-0 border-b-2 px-3 py-2 text-[13px] transition-colors ${
                genre === item ? "border-accent-ink font-semibold text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {item}
              <span className="ml-1 text-[11px] text-faint">{genreCounts.get(item) ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {filtersOpen && (
        <div className="mt-2 rounded-[6px] border border-line bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold tracking-[0.12em] text-faint">获取方式</span>
            {["全部", "免费", "会员"].map((item) => (
              <button
                key={item}
                onClick={() => setAccess(item)}
                className={`rounded-[6px] px-2 py-1 text-[12px] ${
                  access === item ? "bg-accent text-white" : "bg-subtle text-mid"
                }`}
              >
                {item}
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-subtle-2" />
            <span className="text-[11px] font-semibold tracking-[0.12em] text-faint">类型</span>
            {typeOptions.map((item) => (
              <button
                key={item}
                onClick={() => setType(item)}
                className={`rounded-[6px] px-2 py-1 text-[12px] ${
                  type === item ? "bg-active text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {item}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-[12px] text-muted">
              <span>速度上限 {maxBpm}</span>
              <input
                type="range"
                min={60}
                max={200}
                step={2}
                value={maxBpm}
                onChange={(event) => setMaxBpm(Number(event.target.value))}
                className="h-1 w-28 appearance-none rounded-full bg-subtle-2 accent-[var(--accent)]"
                aria-label="速度上限"
              />
            </label>
            {hasFilters && (
              <button onClick={resetFilters} className="text-[12px] font-semibold text-accent-ink hover:text-accent-ink">
                清空筛选</button>
            )}
          </div>
        </div>
      )}

      {packFilter && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-[6px] border border-accent-line bg-accent-soft px-3 py-2">
          <p className="text-[12px] text-accent-ink">
            正在查看采样包：<b className="text-accent-ink">{packFilter}</b>
          </p>
          <button onClick={clearPackFilter} className="flex items-center gap-1 text-[11px] text-accent-ink hover:text-ink">
            返回全部采样包
            <X className="size-3" />
          </button>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
        {packFilter ? (
          <span>
            共 <b className="text-soft">{filtered.length}</b> 段采样</span>
        ) : (
          <span>
            共 <b className="text-soft">{packGroups.length}</b> 个采样包 · <b className="text-soft">{filtered.length}</b> 段采样</span>
        )}
        <Link href="/pricing" className="text-accent-ink hover:text-accent-ink">
          订阅会员，解锁全部采样</Link>
      </div>

      {packFilter ? (
        filtered.length > 0 ? (
          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
            {filtered.map((sample) => (
              <SpliceSoundCard key={sample.id} sample={sample} playlist={filtered} />
            ))}
          </div>
        ) : (
          <div className="mt-3 rounded-[10px] border border-dashed border-line-strong bg-card py-16 text-center">
            <p className="text-[15px] font-semibold text-ink">这个包里没有匹配的声音</p>
            <p className="mt-1 text-[12px] text-muted">换一个关键词，或者清空筛选再试一次。</p>
            <button onClick={resetFilters} className="btn btn-line mt-4 !h-8 !rounded-[6px] !px-3 !text-[12px]">
              清空筛选</button>
          </div>
        )
      ) : packGroups.length > 0 ? (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {packGroups.map((pack) => {
            const playing = isPackGroupPlaying(pack);
            const canPreview = Boolean(pack.previewUrl && previewAvailable[pack.previewUrl]);
            // 预览地址还在探测时不要先显示「暂无预览」，否则会闪一下再变成「试听整包」
            const previewChecking = Boolean(pack.previewUrl) && previewAvailable[pack.previewUrl] === undefined;
            return (
            <div key={pack.title} className={`group overflow-hidden rounded-[10px] border bg-card transition-colors ${playing ? "border-accent/60" : "border-line hover:border-line-hover"}`}>
              <button
                onClick={() => (canPreview ? togglePackPreview(pack) : openPack(pack.title))}
                className="relative block aspect-square w-full overflow-hidden bg-active text-left"
                aria-label={canPreview ? (playing ? `暂停 ${pack.title} 试听` : `试听 ${pack.title}`) : `查看采样包 ${pack.title}`}
              >
                <CoverImage
                  src={pack.cover}
                  alt={`${pack.title} 采样包`}
                  sizes="(max-width: 640px) 50vw, (max-width: 1280px) 33vw, 20vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  iconClassName="size-10"
                />
                <span className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                <span className="absolute left-2 top-2 rounded-[4px] bg-card/90 px-2 py-0.5 text-[9px] font-semibold text-ink">
                  {pack.access}
                </span>
                <span className="absolute right-2 top-2 rounded-[4px] bg-black/45 px-2 py-0.5 text-[9px] font-semibold text-white">
                  {pack.count} 段
                </span>
                {canPreview && (
                  <>
                    <span className={`absolute inset-0 bg-black/15 transition-opacity ${playing ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`} />
                    <span
                      className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                        playing ? "opacity-100" : "opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                      }`}
                    >
                      <span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-white/90 bg-accent text-white shadow-[0_10px_28px_rgba(0,0,0,0.35)] transition-transform group-hover:scale-105">
                        {playing ? <Pause className="size-5" fill="currentColor" /> : <Play className="ml-0.5 size-5" fill="currentColor" />}
                      </span>
                    </span>
                  </>
                )}
              </button>
              <div className="p-2.5">
                <button onClick={() => openPack(pack.title)} className="block w-full truncate text-left text-[13px] font-semibold text-ink hover:text-accent-ink">
                  {pack.title}
                </button>
                <button onClick={() => openPack(pack.title)} className="mt-1 block w-full truncate text-left text-[10px] text-muted hover:text-accent-ink">
                  {toEnglishGenre(pack.genre) || "—"}
                  {pack.bpm ? ` · ${bpmWithUnit(pack.bpm, "拍")}` : ""}
                  {" · "}
                  {pack.count} 段采样
                </button>
                <div className="mt-2 flex items-center justify-between gap-2">
                  {canPreview ? (
                    <button onClick={() => togglePackPreview(pack)} className="flex items-center gap-1 text-[10px] font-semibold text-accent-ink hover:text-ink">
                      {playing ? <Pause className="size-2.5" fill="currentColor" /> : <Play className="size-2.5" fill="currentColor" />}
                      {playing ? "暂停试听" : "试听整包"}
                    </button>
                  ) : previewChecking ? (
                    <span className="text-[10px] text-fainter">试听检测中…</span>
                  ) : (
                    <span className="text-[10px] text-faint">暂无预览</span>
                  )}
                  <button onClick={() => openPack(pack.title)} className="text-[10px] text-muted hover:text-ink">
                    查看采样 →
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3 rounded-[10px] border border-dashed border-line-strong bg-card py-16 text-center">
          <p className="text-[15px] font-semibold text-ink">还没有采样包</p>
          <p className="mt-1 text-[12px] text-muted">导入采样后，这里会按包展示。</p>
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronDown, Play, Search, SlidersHorizontal, X } from "lucide-react";
import { genres as baseGenres, samples, type Sample } from "@/lib/data";
import { SpliceSoundCard } from "@/components/SpliceSoundCard";
import { PackDetail } from "@/components/PackDetail";
import { usePlayerStore } from "@/stores/playerStore";

const sortOptions = [
  { value: "recommended", label: "编辑推荐" },
  { value: "downloads", label: "下载最多" },
  { value: "bpm", label: "速度从慢到快" },
] as const;

type SortValue = (typeof sortOptions)[number]["value"];

const typeOptions = ["全部", "循环", "单次", "人声", "纹理"];

function parseDownloads(value: string): number {
  const number = Number.parseFloat(value);
  return value.includes("万") ? number * 10000 : number;
}

function inGenre(sample: Sample, genre: string): boolean {
  if (genre === "全部") return true;
  if (sample.genre === genre) return true;
  if (genre === "低保真" && sample.pack === "深夜低保真") return true;
  if (genre === "嘻哈" && sample.pack === "街头鼓组") return true;
  return false;
}

export function SpliceBrowser() {
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("全部");
  const [type, setType] = useState("全部");
  const [access, setAccess] = useState("全部");
  const [maxBpm, setMaxBpm] = useState(200);
  const [sort, setSort] = useState<SortValue>("recommended");
  const [packFilter, setPackFilter] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [imported, setImported] = useState<Sample[]>([]);

  const { setPlaylist, setCurrentSound } = usePlayerStore();

  useEffect(() => {
    let active = true;
    fetch("/api/samples", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { samples: [] }))
      .then((payload: { samples?: Sample[] }) => {
        if (active && Array.isArray(payload.samples)) setImported(payload.samples);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pack = params.get("pack");
    const keyword = params.get("q");
    if (pack) setPackFilter(pack);
    if (keyword) setQuery(keyword);
    if (params.get("sort") === "downloads") setSort("downloads");
  }, []);

  const allSamples = useMemo(() => [...imported, ...samples], [imported]);
  const packSamples = useMemo(
    () => (packFilter ? allSamples.filter((sample) => sample.pack === packFilter) : []),
    [allSamples, packFilter]
  );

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
      return {
        title,
        list,
        cover: first.imageUrl ?? "/assets/cover-lofi.jpg",
        genre: first.genre,
        bpm: first.bpm,
        count: list.length,
        access: freeCount === 0 ? "会员" : freeCount === list.length ? "免费" : "含免费",
      };
    });
  }, [filtered]);

  const openPack = (title: string) => {
    setPackFilter(title);
    window.history.replaceState(null, "", `/sounds?pack=${encodeURIComponent(title)}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const playPack = (list: Sample[]) => {
    if (list.length === 0) return;
    setPlaylist(list);
    setCurrentSound(list[0]);
  };

  if (packFilter) {
    return <PackDetail title={packFilter} samples={packSamples} onBack={clearPackFilter} />;
  }

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.16em] text-[#1d4ed8]">采样库</p>
          <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-[-0.03em] md:text-[34px]">浏览采样</h1>
          <p className="mt-1 text-[13px] text-[#74747d]">按风格、类型和速度找到下一段声音。点击封面即可试听。</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-[#74747d]">
            共 <b className="text-[#161618]">{allSamples.length}</b> 段采样 · <b className="text-[#161618]">{allSamples.filter((sample) => sample.free).length}</b> 段免费</span>
          <button onClick={playAll} className="btn btn-coral !h-8 !rounded-[6px] !px-3 !text-[12px]">
            <Play className="size-3" fill="currentColor" />
            播放全部
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-10 min-w-[220px] flex-1 items-center gap-2 rounded-[6px] border border-[#e0e0e5] bg-white px-3 transition-colors focus-within:border-[#1d4ed8]/60">
            <Search className="size-4 shrink-0 text-[#8a8a93]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索采样、采样包或风格…"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-[#161618] outline-none placeholder:text-[#9a9aa3]"
            />
            {query && (
              <button onClick={() => setQuery("")} aria-label="清空搜索" className="text-[#8a8a93] hover:text-[#161618]">
                <X className="size-4" />
              </button>
            )}
          </div>

          <button
            onClick={() => setFiltersOpen((open) => !open)}
            className={`flex h-10 items-center gap-1.5 rounded-[6px] border px-3 text-[13px] font-semibold transition-colors ${
              filtersOpen || hasFilters
                ? "border-[#1d4ed8]/45 bg-[#eef3ff] text-[#1d4ed8]"
                : "border-[#e0e0e5] bg-white text-[#5f5f68] hover:border-[#d5d5dc]"
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            筛选            {hasFilters && <span className="h-1.5 w-1.5 rounded-full bg-[#2563eb]" />}
          </button>

          <label className="flex h-10 items-center gap-1.5 rounded-[6px] border border-[#e0e0e5] bg-white px-3">
            <span className="text-[12px] text-[#8a8a93]">排序</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as SortValue)}
              className="cursor-pointer bg-transparent text-[13px] text-[#3f3f46] outline-none"
            >
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value} className="bg-white">
                  {option.label}
                </option>
              ))}
            </select>
            <ChevronDown className="size-3 text-[#8a8a93]" />
          </label>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 hide-scrollbar">
          {["全部", "免费", "会员"].map((item) => (
            <button
              key={item}
              onClick={() => setAccess(item)}
              className={`shrink-0 rounded-[6px] px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                access === item ? "bg-[#2563eb] text-[#ffffff]" : "bg-white text-[#5f5f68] hover:text-[#161618]"
              }`}
            >
              {item}
            </button>
          ))}
          <span className="mx-1 h-4 w-px shrink-0 bg-[#e0e0e5]" />
          {typeOptions.map((item) => (
            <button
              key={item}
              onClick={() => setType(item)}
              className={`shrink-0 rounded-[6px] px-2.5 py-1.5 text-[12px] transition-colors ${
                type === item ? "bg-[#efeff2] text-[#161618]" : "text-[#74747d] hover:text-[#161618]"
              }`}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-b border-[#222228] pb-0 hide-scrollbar">
          <button
            onClick={() => setGenre("全部")}
            className={`shrink-0 border-b-2 px-3 py-2 text-[13px] font-semibold transition-colors ${
              genre === "全部" ? "border-[#1d4ed8] text-[#161618]" : "border-transparent text-[#74747d] hover:text-[#161618]"
            }`}
          >
            全部
            <span className="ml-1 text-[11px] text-[#9a9aa3]">{allSamples.length}</span>
          </button>
          {genreList.map((item) => (
            <button
              key={item}
              onClick={() => setGenre(item)}
              className={`shrink-0 border-b-2 px-3 py-2 text-[13px] transition-colors ${
                genre === item ? "border-[#1d4ed8] font-semibold text-[#161618]" : "border-transparent text-[#74747d] hover:text-[#161618]"
              }`}
            >
              {item}
              <span className="ml-1 text-[11px] text-[#9a9aa3]">{genreCounts.get(item) ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {filtersOpen && (
        <div className="mt-2 rounded-[6px] border border-[#e6e6ea] bg-white p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold tracking-[0.12em] text-[#9a9aa3]">获取方式</span>
            {["全部", "免费", "会员"].map((item) => (
              <button
                key={item}
                onClick={() => setAccess(item)}
                className={`rounded-[6px] px-2 py-1 text-[12px] ${
                  access === item ? "bg-[#2563eb] text-[#ffffff]" : "bg-[#f1f1f4] text-[#5f5f68]"
                }`}
              >
                {item}
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-[#e0e0e5]" />
            <span className="text-[11px] font-semibold tracking-[0.12em] text-[#9a9aa3]">类型</span>
            {typeOptions.map((item) => (
              <button
                key={item}
                onClick={() => setType(item)}
                className={`rounded-[6px] px-2 py-1 text-[12px] ${
                  type === item ? "bg-[#efeff2] text-[#161618]" : "text-[#74747d] hover:text-[#161618]"
                }`}
              >
                {item}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-[12px] text-[#74747d]">
              <span>速度上限 {maxBpm}</span>
              <input
                type="range"
                min={60}
                max={200}
                step={2}
                value={maxBpm}
                onChange={(event) => setMaxBpm(Number(event.target.value))}
                className="h-1 w-28 appearance-none rounded-full bg-[#e0e0e5] accent-[#1d4ed8]"
                aria-label="速度上限"
              />
            </label>
            {hasFilters && (
              <button onClick={resetFilters} className="text-[12px] font-semibold text-[#1d4ed8] hover:text-[#1d4ed8]">
                清空筛选</button>
            )}
          </div>
        </div>
      )}

      {packFilter && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-[6px] border border-[#cdd9ff] bg-[#eef3ff] px-3 py-2">
          <p className="text-[12px] text-[#3d5a9e]">
            正在查看采样包：<b className="text-[#1d4ed8]">{packFilter}</b>
          </p>
          <button onClick={clearPackFilter} className="flex items-center gap-1 text-[11px] text-[#1d4ed8] hover:text-[#161618]">
            返回全部采样包
            <X className="size-3" />
          </button>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between text-[12px] text-[#74747d]">
        {packFilter ? (
          <span>
            共 <b className="text-[#3f3f46]">{filtered.length}</b> 段采样</span>
        ) : (
          <span>
            共 <b className="text-[#3f3f46]">{packGroups.length}</b> 个采样包 · <b className="text-[#3f3f46]">{filtered.length}</b> 段采样</span>
        )}
        <Link href="/pricing" className="text-[#1d4ed8] hover:text-[#1d4ed8]">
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
          <div className="mt-3 rounded-[10px] border border-dashed border-[#e0e0e5] bg-white py-16 text-center">
            <p className="text-[15px] font-semibold text-[#161618]">这个包里没有匹配的声音</p>
            <p className="mt-1 text-[12px] text-[#74747d]">换一个关键词，或者清空筛选再试一次。</p>
            <button onClick={resetFilters} className="btn btn-line mt-4 !h-8 !rounded-[6px] !px-3 !text-[12px]">
              清空筛选</button>
          </div>
        )
      ) : packGroups.length > 0 ? (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {packGroups.map((pack) => (
            <div key={pack.title} className="group overflow-hidden rounded-[10px] border border-[#e6e6ea] bg-white transition-colors hover:border-[#c9c9d0]">
              <button
                onClick={() => openPack(pack.title)}
                className="relative block aspect-square w-full overflow-hidden bg-[#efeff2] text-left"
                aria-label={`查看采样包 ${pack.title}`}
              >
                <Image
                  src={pack.cover}
                  alt={`${pack.title} 采样包`}
                  fill
                  sizes="(max-width: 640px) 50vw, (max-width: 1280px) 33vw, 20vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                />
                <span className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                <span className="absolute left-2 top-2 rounded-[4px] bg-white/90 px-2 py-0.5 text-[9px] font-semibold text-[#161618]">
                  {pack.access}
                </span>
                <span className="absolute right-2 top-2 rounded-[4px] bg-black/45 px-2 py-0.5 text-[9px] font-semibold text-white">
                  {pack.count} 段
                </span>
                <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#2563eb] text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                  <Play className="ml-0.5 size-3.5" fill="currentColor" />
                </span>
              </button>
              <div className="p-2.5">
                <button onClick={() => openPack(pack.title)} className="block w-full truncate text-left text-[13px] font-semibold text-[#0b0b0f] hover:text-[#1d4ed8]">
                  {pack.title}
                </button>
                <p className="mt-1 truncate text-[10px] text-[#74747d]">
                  {pack.genre}
                  {pack.bpm ? ` · ${pack.bpm} 拍` : ""}
                  {" · "}
                  {pack.count} 段采样
                </p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <button onClick={() => playPack(pack.list)} className="flex items-center gap-1 text-[10px] font-semibold text-[#1d4ed8] hover:text-[#0b0b0f]">
                    <Play className="size-2.5" fill="currentColor" />
                    试听整包
                  </button>
                  <button onClick={() => openPack(pack.title)} className="text-[10px] text-[#74747d] hover:text-[#0b0b0f]">
                    查看采样 →
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 rounded-[10px] border border-dashed border-[#e0e0e5] bg-white py-16 text-center">
          <p className="text-[15px] font-semibold text-[#161618]">还没有采样包</p>
          <p className="mt-1 text-[12px] text-[#74747d]">导入采样后，这里会按包展示。</p>
        </div>
      )}
    </div>
  );
}

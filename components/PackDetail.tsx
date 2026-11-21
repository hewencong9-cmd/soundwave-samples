"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ChevronDown, Download, Heart, Lock, Pause, Play } from "lucide-react";
import type { Sample } from "@/lib/data";
import { WaveBars } from "@/components/WaveBars";
import { usePlayerStore } from "@/stores/playerStore";
import { useCollectionStore } from "@/stores/collectionStore";
import { useDownloadGate } from "@/stores/downloadStore";
import { downloadSample } from "@/lib/download";
import { AFDIAN_MEMBER_URL, AFDIAN_READY } from "@/lib/afdian";

interface PackDetailProps {
  title: string;
  samples: Sample[];
  onBack: () => void;
}

function duration(value: string): string {
  return !value || value === "0:00" ? "—" : value;
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`flex h-7 items-center gap-1 rounded-[5px] border border-[#d8d8e2] bg-white pl-2.5 pr-1.5 ${disabled ? "opacity-45" : ""}`}>
      <span className="text-[9px] text-[#9a9aa3]">{label}</span>
      <div className="relative flex items-center">
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          className="max-w-[96px] cursor-pointer appearance-none bg-transparent pr-4 text-[10px] font-semibold text-[#3f3f46] outline-none disabled:cursor-not-allowed"
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {option === "全部" ? "全部" : label === "BPM" ? `${option} BPM` : option}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-0 size-3 text-[#9a9aa3]" />
      </div>
    </label>
  );
}

interface QuickTag {
  label: string;
  kind: "genre" | "key" | "bpm" | "type";
  value: string;
}

export function PackDetail({ title, samples, onBack }: PackDetailProps) {
  const [type, setType] = useState("全部");
  const [genreFilter, setGenreFilter] = useState("全部");
  const [keyFilter, setKeyFilter] = useState("全部");
  const [bpmFilter, setBpmFilter] = useState("全部");
  const { currentSound, isPlaying, setPlaylist, setCurrentSound, setIsPlaying } = usePlayerStore();
  const favorites = useCollectionStore((state) => state.favorites);
  const toggleFavorite = useCollectionStore((state) => state.toggleFavorite);
  const openDownloadGate = useDownloadGate((state) => state.open);

  const cover = samples[0]?.imageUrl ?? "/assets/cover-lofi.jpg";
  const genre = samples[0]?.genre ?? "采样";
  const bpm = samples[0]?.bpm ?? 0;
  const freeCount = samples.filter((sample) => sample.free).length;
  const types = useMemo(() => ["全部", ...Array.from(new Set(samples.map((sample) => sample.type)))], [samples]);
  const genreOptions = useMemo(() => ["全部", ...Array.from(new Set(samples.map((sample) => sample.genre).filter(Boolean)))], [samples]);
  const keyOptions = useMemo(() => ["全部", ...Array.from(new Set(samples.map((sample) => sample.key).filter(Boolean)))], [samples]);
  const bpmOptions = useMemo(
    () => ["全部", ...Array.from(new Set(samples.map((sample) => String(sample.bpm || "")).filter(Boolean))).sort((a, b) => Number(a) - Number(b))],
    [samples]
  );
  const quickTags = useMemo<QuickTag[]>(() => {
    const tags: QuickTag[] = [];
    genreOptions.filter((item) => item !== "全部").forEach((item) => tags.push({ label: item, kind: "genre", value: item }));
    types.filter((item) => item !== "全部").forEach((item) => tags.push({ label: item, kind: "type", value: item }));
    bpmOptions.filter((item) => item !== "全部").slice(0, 3).forEach((item) => tags.push({ label: `${item} BPM`, kind: "bpm", value: item }));
    keyOptions.filter((item) => item !== "全部").slice(0, 3).forEach((item) => tags.push({ label: item, kind: "key", value: item }));
    return tags.slice(0, 14);
  }, [genreOptions, types, bpmOptions, keyOptions]);
  const hasFilters = type !== "全部" || genreFilter !== "全部" || keyFilter !== "全部" || bpmFilter !== "全部";
  const visible = useMemo(
    () =>
      samples.filter(
        (sample) =>
          (type === "全部" || sample.type === type) &&
          (genreFilter === "全部" || sample.genre === genreFilter) &&
          (keyFilter === "全部" || sample.key === keyFilter) &&
          (bpmFilter === "全部" || String(sample.bpm || "") === bpmFilter)
      ),
    [samples, type, genreFilter, keyFilter, bpmFilter]
  );
  const playingPack = Boolean(isPlaying && currentSound && samples.some((sample) => sample.id === currentSound.id));

  const resetFilters = () => {
    setType("全部");
    setGenreFilter("全部");
    setKeyFilter("全部");
    setBpmFilter("全部");
  };

  const playAll = () => {
    if (visible.length === 0) return;
    if (playingPack) {
      setIsPlaying(false);
      return;
    }
    setPlaylist(visible);
    setCurrentSound(visible[0]);
  };

  const playSample = (sample: Sample) => {
    if (currentSound?.id === sample.id) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist(visible);
    setCurrentSound(sample);
  };

  const download = (sample: Sample) => {
    if (sample.free) downloadSample(sample);
    else openDownloadGate(sample);
  };

  return (
    <div className="min-h-[calc(100vh-64px)] bg-white text-[#0b0b0f]">
      <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7">
        <button onClick={onBack} className="flex items-center gap-1.5 text-[11px] text-[#74747d] transition-colors hover:text-[#0b0b0f]">
          <ArrowLeft className="size-3.5" />
          返回全部采样包
        </button>

        <header className="mt-5 flex flex-col gap-6 md:flex-row md:items-start">
          <div className="relative h-40 w-40 shrink-0 overflow-hidden rounded-[6px] border border-[#e6e6ea] md:h-[240px] md:w-[240px]">
            <Image src={cover} alt={`${title} 采样包封面`} fill sizes="240px" className="object-cover" />
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold tracking-[0.14em] text-[#1d4ed8]">soundwave / 官方采样包</p>
            <h1 className="mt-2 text-[34px] font-bold leading-[1.05] tracking-[-0.04em] md:text-[46px]">{title}</h1>
            <p className="mt-3 text-[13px] text-[#5f5f68]">
              {genre}
              {bpm ? ` · 每分钟 ${bpm} 拍` : ""}
              {" · "}
              {samples.length} 段采样
              {freeCount > 0 ? ` · ${freeCount} 段免费` : ""}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button onClick={playAll} className="flex h-10 items-center gap-2 rounded-[6px] bg-[#2563eb] px-4 text-[12px] font-bold text-white hover:bg-[#1d4ed8]">
                {playingPack ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4" fill="currentColor" />}
                {playingPack ? "暂停整包" : "试听整包"}
              </button>
              {AFDIAN_READY ? (
                <a
                  href={AFDIAN_MEMBER_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-10 items-center gap-2 rounded-[6px] border border-[#d8d8e2] px-4 text-[12px] font-semibold text-[#3f3f46] hover:border-[#2563eb] hover:text-[#0b0b0f]"
                >
                  <Download className="size-4" />
                  订阅下载
                </a>
              ) : (
                <Link href="/pricing" className="flex h-10 items-center gap-2 rounded-[6px] border border-[#d8d8e2] px-4 text-[12px] font-semibold text-[#3f3f46] hover:border-[#2563eb] hover:text-[#0b0b0f]">
                  <Download className="size-4" />
                  查看订阅
                </Link>
              )}
              <button
                onClick={() => {
                  if (samples[0]) toggleFavorite(samples[0].id);
                }}
                aria-label="收藏采样包"
                className="flex h-10 w-10 items-center justify-center rounded-[6px] border border-[#d8d8e2] text-[#9a9aa3] hover:border-[#2563eb] hover:text-[#0b0b0f]"
              >
                <Heart className="size-4" fill={samples[0] && favorites.includes(samples[0].id) ? "currentColor" : "none"} />
              </button>
            </div>
          </div>
        </header>

        <div className="mt-6 border-y border-[#e6e6ea] py-4">
          <p className="max-w-[960px] text-[12px] leading-relaxed text-[#5f5f68]">
            {title}，包含 {samples.length} 段可直接放进工程的循环、单次采样与纹理。免费采样可直接下载，会员采样订阅后下载。
          </p>
        </div>

        <div className="mt-5">
          <div className="flex items-end gap-5 border-b border-[#e6e6ea]">
            {["全部", ...types.filter((item) => item !== "全部")].map((item) => {
              const count = item === "全部" ? samples.length : samples.filter((sample) => sample.type === item).length;
              return (
                <button
                  key={item}
                  onClick={() => setType(item)}
                  className={`-mb-px border-b-2 pb-2 text-[12px] transition-colors ${
                    type === item ? "border-[#2563eb] font-semibold text-[#0b0b0f]" : "border-transparent text-[#74747d] hover:text-[#0b0b0f]"
                  }`}
                >
                  {item}
                  <span className="ml-1 text-[10px] text-[#9a9aa3]">{count}</span>
                </button>
              );
            })}
            <span className="ml-auto pb-2 text-[10px] text-[#9a9aa3]">
              {visible.length} / {samples.length} 段
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <FilterSelect label="风格" value={genreFilter} options={genreOptions} onChange={setGenreFilter} />
            <FilterSelect label="调性" value={keyFilter} options={keyOptions} onChange={setKeyFilter} disabled={keyOptions.length <= 1} />
            <FilterSelect label="BPM" value={bpmFilter} options={bpmOptions} onChange={setBpmFilter} disabled={bpmOptions.length <= 1} />
            <FilterSelect label="类型" value={type} options={types} onChange={setType} />
            {hasFilters && (
              <button onClick={resetFilters} className="h-7 rounded-[5px] px-2 text-[10px] font-semibold text-[#1d4ed8] hover:bg-[#eef3ff]">
                清空筛选
              </button>
            )}
          </div>

          {quickTags.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {quickTags.map((tag) => {
                const active =
                  (tag.kind === "genre" && genreFilter === tag.value) ||
                  (tag.kind === "type" && type === tag.value) ||
                  (tag.kind === "bpm" && bpmFilter === tag.value) ||
                  (tag.kind === "key" && keyFilter === tag.value);
                return (
                  <button
                    key={`${tag.kind}-${tag.value}`}
                    onClick={() => {
                      if (active) {
                        if (tag.kind === "genre") setGenreFilter("全部");
                        if (tag.kind === "type") setType("全部");
                        if (tag.kind === "bpm") setBpmFilter("全部");
                        if (tag.kind === "key") setKeyFilter("全部");
                        return;
                      }
                      if (tag.kind === "genre") setGenreFilter(tag.value);
                      if (tag.kind === "type") setType(tag.value);
                      if (tag.kind === "bpm") setBpmFilter(tag.value);
                      if (tag.kind === "key") setKeyFilter(tag.value);
                    }}
                    className={`rounded-[4px] border px-2 py-1 text-[10px] transition-colors ${
                      active
                        ? "border-[#cbd9ff] bg-[#eef3ff] text-[#1d4ed8]"
                        : "border-[#e0e0e5] bg-white text-[#5f5f68] hover:border-[#c9c9d0] hover:text-[#0b0b0f]"
                    }`}
                  >
                    {tag.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-3 overflow-hidden rounded-[8px] border border-[#e6e6ea]">
            <div className="hidden grid-cols-[36px_minmax(0,1fr)_220px_52px_52px_64px_72px] items-center gap-3 border-b border-[#e6e6ea] bg-[#f7f7f8] px-3 py-2 text-[9px] font-semibold text-[#9a9aa3] md:grid">
              <span />
              <span>采样名</span>
              <span>波形</span>
              <span>时长</span>
              <span>调性</span>
              <span>速度</span>
              <span />
            </div>

            {visible.map((sample) => {
              const active = currentSound?.id === sample.id;
              const liked = favorites.includes(sample.id);
              return (
                <div
                  key={sample.id}
                  onClick={() => playSample(sample)}
                  className={`group grid cursor-pointer grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2 border-b border-[#ececf0] px-2.5 py-2.5 transition-colors last:border-b-0 md:grid-cols-[36px_minmax(0,1fr)_220px_52px_52px_64px_72px] md:gap-3 md:px-3 ${
                    active ? "bg-[#eef3ff]" : "hover:bg-[#f7f7f8]"
                  }`}
                >
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      playSample(sample);
                    }}
                    aria-label={active && isPlaying ? "暂停采样" : "试听采样"}
                    className={`flex h-7 w-7 items-center justify-center rounded-full ${
                      active ? "bg-[#2563eb] text-white" : "bg-[#f1f1f4] text-[#5f5f68] group-hover:bg-[#2563eb] group-hover:text-white"
                    }`}
                  >
                    {active && isPlaying ? <Pause className="size-3" fill="currentColor" /> : <Play className="ml-0.5 size-3" fill="currentColor" />}
                  </button>

                  <div className="min-w-0">
                    <p className={`truncate text-[12px] font-medium ${active ? "text-[#1d4ed8]" : "text-[#3f3f46]"}`}>{sample.title}</p>
                    <p className="mt-0.5 truncate text-[9px] text-[#9a9aa3]">
                      {sample.genre} · {sample.type}
                      {sample.free ? <span className="ml-1.5 text-[#1d4ed8]">免费</span> : null}
                    </p>
                  </div>

                  <div className="hidden h-9 text-[#3f3f46] md:block">
                    <WaveBars seed={sample.id} active={active && isPlaying} bars={56} peaks={sample.waveform} />
                  </div>
                  <span className="hidden text-[10px] text-[#74747d] md:block">{duration(sample.length)}</span>
                  <span className="hidden truncate text-[10px] text-[#74747d] md:block">{sample.key || "—"}</span>
                  <span className="hidden text-[10px] text-[#74747d] md:block">{sample.bpm ? `${sample.bpm}` : "—"}</span>

                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleFavorite(sample.id);
                      }}
                      aria-label={liked ? "取消收藏" : "收藏采样"}
                      className={`flex h-6 w-6 items-center justify-center rounded-[4px] ${liked ? "text-[#7da2ff]" : "text-[#9a9aa3] hover:text-[#0b0b0f]"}`}
                    >
                      <Heart className="size-3.5" fill={liked ? "currentColor" : "none"} />
                    </button>
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        download(sample);
                      }}
                      aria-label={sample.free ? "下载采样" : "订阅后下载"}
                      className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[#9a9aa3] hover:text-[#0b0b0f]"
                    >
                      {sample.free ? <Download className="size-3.5" /> : <Lock className="size-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {visible.length === 0 && (
            <div className="rounded-[8px] border border-dashed border-[#e0e0e5] py-12 text-center">
              <p className="text-[12px] text-[#5f5f68]">这个类型下还没有采样</p>
              <button onClick={() => setType("全部")} className="mt-3 text-[10px] font-semibold text-[#7da2ff]">
                查看全部
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

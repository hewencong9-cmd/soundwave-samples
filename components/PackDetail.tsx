"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Heart, Loader2, Lock, Pause, Play, X } from "lucide-react";
import type { Sample } from "@/lib/data";
import { bpmWithUnit, summarizePackBpm } from "@/lib/bpm";
import { resolvePackCover } from "@/lib/pack-cover";
import { usePackPreviewAvailability } from "@/lib/use-pack-preview";
import { CoverImage } from "@/components/CoverImage";
import { PackCoverButton } from "@/components/PackCoverButton";
import { PackDeleteButton } from "@/components/PackDeleteButton";
import { PackDescriptionButton } from "@/components/PackDescriptionButton";
import { PackRenameButton } from "@/components/PackRenameButton";
import { PackGenreButton } from "@/components/PackGenreButton";
import { PackAccessButton } from "@/components/PackAccessButton";
import { WaveBars } from "@/components/WaveBars";
import { useAdmin } from "@/lib/useAdmin";
import { usePlayerStore } from "@/stores/playerStore";
import { useCollectionStore } from "@/stores/collectionStore";
import { useDownloadGate } from "@/stores/downloadStore";
import { useMembershipStore } from "@/stores/membershipStore";
import { useQuotaStore } from "@/stores/quotaStore";
import { downloadSample } from "@/lib/download";
import { openDownloadUrl, requestDownload } from "@/lib/download-client";
import { AFDIAN_MEMBER_URL, AFDIAN_READY } from "@/lib/afdian";
import { UNCLASSIFIED, instrumentSortIndex } from "@/lib/instruments";
import { toEnglishGenre } from "@/lib/genres";

interface PackDetailProps {
  title: string;
  samples: Sample[];
  onBack: () => void;
}

const PAGE_SIZES = [50, 100] as const;
const DEFAULT_PAGE_SIZE = 100;

function duration(value: string): string {
  return !value || value === "0:00" ? "—" : value;
}

/** MIDI 包体积：小于 1MB 用 KB，避免显示成 0.0MB */
function midiSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/** 生成页码按钮：页数少时全量展示，多时保留首页/尾页与当前页附近的窗口 */
function pageItems(current: number, total: number): Array<number | "gap"> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const items: Array<number | "gap"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push("gap");
  for (let page = start; page <= end; page += 1) items.push(page);
  if (end < total - 1) items.push("gap");
  items.push(total);
  return items;
}

function FilterDropdown({
  label,
  value,
  options,
  onChange,
  disabled = false,
  unit,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  disabled?: boolean;
  unit?: string;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [position, setPosition] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    minWidth: number;
    maxHeight: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const optionText = (option: string) => (unit && option !== "全部" ? `${option} ${unit}` : option);

  /** 用 fixed 定位计算浮层坐标：靠近视口底部时向上展开，并限制高度 */
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const panelWidth = Math.max(rect.width, 160);
    const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
    const maxHeight = Math.min(320, Math.max(140, openUp ? spaceAbove : spaceBelow));
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - panelWidth - 8)),
      ...(openUp ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }),
      minWidth: panelWidth,
      maxHeight,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    // 页面或筛选行滚动时关闭浮层，避免浮层与触发器错位
    const onScroll = (event: Event) => {
      if (panelRef.current && event.target instanceof Node && panelRef.current.contains(event.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onEscape);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const option = panelRef.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`);
    option?.scrollIntoView({ block: "nearest" });
  }, [open, highlight]);

  const openPanel = () => {
    if (disabled) return;
    setHighlight(Math.max(0, options.indexOf(value)));
    place();
    setOpen(true);
  };

  const choose = (option: string) => {
    onChange(option);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openPanel();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((current) => (current + 1) % options.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((current) => (current - 1 + options.length) % options.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setHighlight(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setHighlight(options.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(options[highlight]);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const active = value !== "全部";

  return (
    <div className="shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openPanel())}
        onKeyDown={onKeyDown}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        className={`flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11px] transition-colors ${
          disabled
            ? "cursor-not-allowed border-line-soft bg-card text-fainter"
            : open
              ? "border-accent bg-card text-ink"
              : active
                ? "border-accent-line bg-accent-softer text-accent-ink hover:border-accent-line-strong"
                : "border-line-strong bg-card text-soft hover:border-line-hover"
        }`}
      >
        <span className={`text-[10px] ${active ? "text-accent-ink-muted" : "text-faint"}`}>{label}</span>
        <span className="text-[10px] text-fainter">·</span>
        <span className="max-w-[110px] truncate font-semibold">{value === "全部" ? "全部" : optionText(value)}</span>
        <ChevronDown className={`size-3 transition-transform ${open ? "rotate-180 text-accent-ink" : active ? "text-accent-ink-muted" : "text-faint"}`} />
      </button>

      {open &&
        position &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            id={listboxId}
            className="fixed overflow-y-auto rounded-[8px] border border-menu-line bg-menu p-1 shadow-[0_18px_45px_rgba(9,9,14,0.45)]"
            style={{
              left: position.left,
              top: position.top,
              bottom: position.bottom,
              minWidth: position.minWidth,
              maxHeight: position.maxHeight,
              zIndex: 1000,
            }}
          >
            <ul role="listbox" aria-label={label}>
              {options.map((option, index) => {
                const selected = option === value;
                return (
                  <li key={option}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-index={index}
                      onClick={() => choose(option)}
                      onMouseEnter={() => setHighlight(index)}
                      className={`flex w-full items-center justify-between gap-3 rounded-[5px] px-2 py-1.5 text-left text-[11px] transition-colors ${
                        highlight === index ? "bg-menu-hover text-menu-text-strong" : "text-menu-text"
                      }`}
                    >
                      <span className="truncate">{optionText(option)}</span>
                      {selected && <Check className="size-3 shrink-0 text-accent-ink" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>,
          document.body
        )}
    </div>
  );
}

export function PackDetail({ title, samples, onBack }: PackDetailProps) {
  const [type, setType] = useState("全部");
  const [keyFilter, setKeyFilter] = useState("全部");
  const [bpmFilter, setBpmFilter] = useState("全部");
  const [instrumentFilter, setInstrumentFilter] = useState("全部");
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  const tableRef = useRef<HTMLDivElement>(null);
  const { currentSound, isPlaying, setPlaylist, setCurrentSound, setIsPlaying } = usePlayerStore();
  const favorites = useCollectionStore((state) => state.favorites);
  const toggleFavorite = useCollectionStore((state) => state.toggleFavorite);
  const packFavorites = useCollectionStore((state) => state.packFavorites);
  const togglePackFavorite = useCollectionStore((state) => state.togglePackFavorite);
  const packLiked = packFavorites.includes(title);
  const openDownloadGate = useDownloadGate((state) => state.open);
  const isMember = useMembershipStore((state) => state.member);
  const quota = useQuotaStore((state) => state.snapshot);
  const quotaReady = useQuotaStore((state) => state.ready);
  const isAdmin = useAdmin();
  const [coverOverride, setCoverOverride] = useState<string | null>(null);
  const [descriptionOverride, setDescriptionOverride] = useState<string | null>(null);
  const [packDialogOpen, setPackDialogOpen] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [midiState, setMidiState] = useState<"idle" | "loading" | "done">("idle");
  const [midiError, setMidiError] = useState<string | null>(null);

  // 切换采样包时清掉本地覆盖，避免显示上一个包的介绍
  useEffect(() => {
    setDescriptionOverride(null);
  }, [title]);

  const cover = coverOverride ?? resolvePackCover(samples);
  const savedDescription = samples.find((sample) => sample.packDescription?.trim())?.packDescription?.trim() ?? "";
  const packDescription = (descriptionOverride ?? savedDescription).trim();
  const genre = toEnglishGenre(samples[0]?.genre) || "Sample";
  const bpmSummary = summarizePackBpm(samples);
  const freeCount = samples.filter((sample) => sample.free).length;
  const downloadedSet = useMemo(() => new Set(quota?.downloaded ?? []), [quota?.downloaded]);
  const chargeableSamples = useMemo(() => samples.filter((sample) => !sample.free && !sample.uploaded), [samples]);
  const newChargeable = useMemo(
    () => chargeableSamples.filter((sample) => !downloadedSet.has(sample.id)),
    [chargeableSamples, downloadedSet]
  );
  const packCostTimes = Math.round((newChargeable.length * 7) / 10);
  const ownedCount = samples.length - newChargeable.length;
  const remainingTimes = quota?.balance ?? 0;
  const packAffordable = newChargeable.length === 0 || (isMember && remainingTimes >= packCostTimes);
  const packExhausted = isMember && newChargeable.length > 0 && remainingTimes < packCostTimes;
  const types = useMemo(() => ["全部", ...Array.from(new Set(samples.map((sample) => sample.type)))], [samples]);
  const keyOptions = useMemo(() => ["全部", ...Array.from(new Set(samples.map((sample) => sample.key).filter(Boolean)))], [samples]);
  const bpmOptions = useMemo(
    () => ["全部", ...Array.from(new Set(samples.map((sample) => String(sample.bpm || "")).filter(Boolean))).sort((a, b) => Number(a) - Number(b))],
    [samples]
  );
  // 只列出这个包里实际存在的分类，避免空选项
  const instrumentOptions = useMemo(() => {
    const present = new Set(samples.map((sample) => sample.instrument || UNCLASSIFIED));
    return ["全部", ...[...present].sort((a, b) => instrumentSortIndex(a) - instrumentSortIndex(b))];
  }, [samples]);
  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; text: string; clear: () => void }> = [];
    if (instrumentFilter !== "全部")
      chips.push({ key: "instrument", label: "乐器", text: instrumentFilter, clear: () => { setInstrumentFilter("全部"); setPage(1); } });
    if (keyFilter !== "全部")
      chips.push({ key: "key", label: "调性", text: keyFilter, clear: () => { setKeyFilter("全部"); setPage(1); } });
    if (bpmFilter !== "全部")
      chips.push({ key: "bpm", label: "BPM", text: bpmFilter, clear: () => { setBpmFilter("全部"); setPage(1); } });
    return chips;
  }, [instrumentFilter, keyFilter, bpmFilter]);
  const hasFilters = type !== "全部" || activeChips.length > 0;
  const visible = useMemo(
    () =>
      samples.filter(
        (sample) =>
          (type === "全部" || sample.type === type) &&
          (keyFilter === "全部" || sample.key === keyFilter) &&
          (bpmFilter === "全部" || String(sample.bpm || "") === bpmFilter) &&
          (instrumentFilter === "全部" || (sample.instrument || UNCLASSIFIED) === instrumentFilter)
      ),
    [samples, type, keyFilter, bpmFilter, instrumentFilter]
  );
  // 只渲染当前页，避免把整包数百行一次性挂到 DOM
  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedSamples = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return visible.slice(start, start + pageSize);
  }, [visible, currentPage, pageSize]);
  const packPreviewUrl = samples.find((sample) => Boolean(sample.packPreviewUrl))?.packPreviewUrl ?? "";
  const midiSource = samples.find((sample) => Boolean(sample.packMidiUrl));
  const midiUrl = midiSource?.packMidiUrl ?? "";
  const midiSizeText = midiSizeLabel(midiSource?.packMidiSize ?? 0);
  const previewUrls = useMemo(() => (packPreviewUrl ? [packPreviewUrl] : []), [packPreviewUrl]);
  const previewAvailable = usePackPreviewAvailability(previewUrls);
  // 只有包预览音频存在且预检可播时才允许显示试听入口，绝不用包内采样冒充
  const canPreview = Boolean(packPreviewUrl && previewAvailable[packPreviewUrl]);
  const previewId = `pack-preview-${title}`;
  const playingPreview = Boolean(isPlaying && currentSound?.id === previewId);

  const goToPage = (next: number) => {
    const target = Math.max(1, Math.min(next, totalPages));
    if (target === currentPage) return;
    setPage(target);
    tableRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const changePageSize = (size: number) => {
    if (size === pageSize) return;
    setPageSize(size);
    setPage(1);
  };

  const resetFilters = () => {
    setType("全部");
    setKeyFilter("全部");
    setBpmFilter("全部");
    setInstrumentFilter("全部");
    setPage(1);
  };

  const togglePackPreview = () => {
    if (!canPreview) return;
    if (currentSound?.id === previewId) {
      setIsPlaying(!isPlaying);
      return;
    }
    const base = samples[0];
    if (!base) return;
    const preview: Sample = { ...base, id: previewId, title: `${title} · 包预览`, audioUrl: packPreviewUrl };
    setPlaylist([preview]);
    setCurrentSound(preview);
  };

  const playSample = (sample: Sample) => {
    if (currentSound?.id === sample.id) {
      setIsPlaying(!isPlaying);
      return;
    }
    setPlaylist(visible);
    setCurrentSound(sample);
  };

  const download = async (sample: Sample) => {
    const free = Boolean(sample.free || sample.uploaded);
    const owned = downloadedSet.has(sample.id);
    if (!free && !owned && (!isMember || remainingTimes <= 0)) {
      openDownloadGate(sample);
      return;
    }
    const result = await downloadSample(sample);
    useQuotaStore.getState().apply(result.snapshot);
    if (result.ok && result.url) openDownloadUrl(result.url);
    else openDownloadGate(sample);
  };

  const confirmPackDownload = async () => {
    if (packBusy) return;
    setPackBusy(true);
    setPackError(null);
    const result = await requestDownload({ kind: "pack", pack: title });
    useQuotaStore.getState().apply(result.snapshot);
    if (result.ok && result.url) {
      setPackBusy(false);
      setPackDialogOpen(false);
      openDownloadUrl(result.url);
      return;
    }
    setPackBusy(false);
    setPackError(result.message ?? "下载失败，请稍后再试");
  };

  const downloadMidi = async () => {
    if (!midiUrl || midiState === "loading") return;
    setMidiState("loading");
    setMidiError(null);
    const result = await requestDownload({ kind: "midi", pack: title });
    useQuotaStore.getState().apply(result.snapshot);
    if (result.ok && result.url) {
      openDownloadUrl(result.url);
      setMidiState("done");
      window.setTimeout(() => setMidiState("idle"), 4000);
      return;
    }
    setMidiState("idle");
    setMidiError(result.message ?? "下载失败，请稍后再试");
  };

  return (
    <div className="min-h-[calc(100vh-64px)] bg-card text-ink">
      <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7">
        <button onClick={onBack} className="flex items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-ink">
          <ArrowLeft className="size-3.5" />
          返回全部采样包
        </button>

        <header className="mt-5 flex flex-col gap-6 md:flex-row md:items-start">
          <div className="relative h-40 w-40 shrink-0 overflow-hidden rounded-[6px] border border-line md:h-[240px] md:w-[240px]">
            <CoverImage src={cover} alt={`${title} 采样包封面`} sizes="240px" className="object-cover" iconClassName="size-12" />
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="mt-2 text-[34px] font-bold leading-[1.05] tracking-[-0.04em] md:text-[46px]">{title}</h1>
            <p className="mt-3 text-[13px] text-mid">
              {genre}
              {bpmSummary ? ` · ${bpmWithUnit(bpmSummary, "拍")}` : ""}
              {" · "}
              {samples.length} 段采样
              {freeCount > 0 ? ` · ${freeCount} 段免费` : ""}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2 [&>a]:shrink-0 [&>a]:whitespace-nowrap [&>button]:shrink-0 [&>button]:whitespace-nowrap">
              {canPreview && (
                <button
                  onClick={togglePackPreview}
                  className="flex h-10 items-center gap-2 rounded-[6px] bg-accent px-4 text-[12px] font-bold text-white hover:bg-accent-strong"
                >
                  {playingPreview ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4" fill="currentColor" />}
                  {playingPreview ? "暂停试听" : "试听整包"}
                </button>
              )}
              {(isMember || newChargeable.length === 0) && (
                <button
                  onClick={() => {
                    setPackError(null);
                    setPackDialogOpen(true);
                  }}
                  disabled={!packAffordable}
                  title={!packAffordable ? `本月额度已用完，${quota?.nextResetLabel ?? "下月 1 日"}恢复 45 次` : undefined}
                  className={`flex h-10 items-center gap-2 rounded-[6px] px-4 text-[12px] font-semibold transition-colors ${
                    packAffordable
                      ? "bg-solid text-on-solid hover:bg-solid-hover"
                      : "cursor-not-allowed bg-subtle text-fainter"
                  }`}
                >
                  <Download className="size-4" />
                  下载整包
                  {newChargeable.length > 0 ? ` · 扣 ${packCostTimes} 次` : " · 不扣次数"}
                </button>
              )}
              {isMember && (
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    packExhausted ? "bg-warn-soft text-warn" : "bg-accent-soft text-accent-ink"
                  }`}
                >
                  {quotaReady ? `本月剩余 ${remainingTimes} 次` : "额度读取中…"}
                </span>
              )}
              {!isMember && AFDIAN_READY ? (
                <a
                  href={AFDIAN_MEMBER_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-10 items-center gap-2 rounded-[6px] border border-line-strong px-4 text-[12px] font-semibold text-soft hover:border-accent hover:text-ink"
                >
                  <Download className="size-4" />
                  订阅下载
                </a>
              ) : !isMember ? (
                <Link href="/pricing" className="flex h-10 items-center gap-2 rounded-[6px] border border-line-strong px-4 text-[12px] font-semibold text-soft hover:border-accent hover:text-ink">
                  <Download className="size-4" />
                  查看订阅
                </Link>
              ) : null}
              <button
                onClick={() => togglePackFavorite(title)}
                aria-label={packLiked ? "取消收藏采样包" : "收藏采样包"}
                aria-pressed={packLiked}
                className={`flex h-10 w-10 items-center justify-center rounded-[6px] border transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/60 ${
                  packLiked
                    ? "border-pink bg-danger-soft text-pink"
                    : "border-line-strong text-faint hover:border-accent hover:text-ink"
                }`}
              >
                <Heart className="size-4" fill={packLiked ? "currentColor" : "none"} />
              </button>
              {isAdmin && (
                <PackCoverButton pack={title} samples={samples} currentCover={cover} onUpdated={(url) => setCoverOverride(url)} />
              )}
              {isAdmin && (
                <PackDescriptionButton pack={title} current={descriptionOverride ?? savedDescription} onUpdated={(value) => setDescriptionOverride(value)} />
              )}
              {isAdmin && <PackRenameButton pack={title} />}
              {isAdmin && <PackGenreButton pack={title} currentGenre={samples[0]?.genre ?? ""} count={samples.length} />}
              {isAdmin && <PackAccessButton pack={title} total={samples.length} freeCount={freeCount} />}
              {isAdmin && <PackDeleteButton pack={title} />}
            </div>

            {packExhausted && (
              <p className="mt-2 text-[11px] leading-relaxed text-warn">
                本月额度已用完，{quota?.nextResetLabel ?? "下月 1 日"}恢复 45 次。加量包与单包买断即将上线；已下载的采样仍可随时重新下载。
              </p>
            )}
          </div>
        </header>

        <div className="mt-6 border-y border-line py-4">
          <p className="max-w-[960px] whitespace-pre-line text-[12px] leading-relaxed text-mid">
            {packDescription || `${title}，包含 ${samples.length} 段可直接放进工程的循环、单次采样与纹理。免费采样可直接下载，会员采样订阅后下载。`}
          </p>
        </div>

        <div className="mt-5">
          <div className="flex items-end gap-5 border-b border-line">
            {["全部", ...types.filter((item) => item !== "全部")].map((item) => {
              const count = item === "全部" ? samples.length : samples.filter((sample) => sample.type === item).length;
              return (
                <button
                  key={item}
                  onClick={() => {
                    setType(item);
                    setPage(1);
                  }}
                  className={`-mb-px border-b-2 pb-2 text-[12px] transition-colors ${
                    type === item ? "border-accent font-semibold text-ink" : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {item}
                  <span className="ml-1 text-[10px] text-faint">{count}</span>
                </button>
              );
            })}
            <div className="ml-auto flex items-center gap-2 pb-2">
              {midiUrl && (
                <button
                  type="button"
                  onClick={() => void downloadMidi()}
                  disabled={midiState === "loading"}
                  title={midiSource?.packMidiName || "下载该采样包的 MIDI 文件"}
                  className="flex h-6 shrink-0 items-center gap-1 rounded-[4px] border border-success-line bg-success-soft px-2 text-[10px] font-semibold text-success-ink transition-colors hover:border-success disabled:opacity-60"
                >
                  {midiState === "loading" ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : midiState === "done" ? (
                    <Check className="size-3" />
                  ) : (
                    <Download className="size-3" />
                  )}
                  {midiState === "loading"
                    ? "准备下载…"
                    : midiState === "done"
                      ? "已开始下载"
                      : `下载 MIDI 包${midiSizeText ? `（${midiSizeText}）` : ""}`}
                </button>
              )}
              <span className="text-[10px] text-faint">
                {visible.length} / {samples.length} 段
              </span>
            </div>
          </div>

          {midiError && <p className="mt-1 text-[10px] leading-relaxed text-danger">{midiError}</p>}

          <div className="mt-3 flex items-center gap-2">
            <div className="hide-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
              <FilterDropdown
                label="乐器"
                value={instrumentFilter}
                options={instrumentOptions}
                onChange={(value) => { setInstrumentFilter(value); setPage(1); }}
                disabled={instrumentOptions.length <= 1}
              />
              <FilterDropdown
                label="调性"
                value={keyFilter}
                options={keyOptions}
                onChange={(value) => { setKeyFilter(value); setPage(1); }}
                disabled={keyOptions.length <= 1}
              />
              <FilterDropdown
                label="BPM"
                value={bpmFilter}
                options={bpmOptions}
                onChange={(value) => { setBpmFilter(value); setPage(1); }}
                disabled={bpmOptions.length <= 1}
                unit="BPM"
              />
            </div>
            {hasFilters && (
              <button
                onClick={resetFilters}
                className="flex h-8 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[11px] font-semibold text-accent-ink transition-colors hover:bg-accent-soft"
              >
                <X className="size-3" />
                清除筛选
              </button>
            )}
          </div>

          {activeChips.length > 0 && (
            <div className="hide-scrollbar mt-2 flex items-center gap-1.5 overflow-x-auto">
              {activeChips.map((chip) => (
                <button
                  key={chip.key}
                  onClick={chip.clear}
                  className="group flex h-6 shrink-0 items-center gap-1 rounded-[4px] border border-accent-line bg-accent-softer pl-2 pr-1.5 text-[10px] text-accent-ink transition-colors hover:border-accent-line-strong"
                  aria-label={`移除${chip.label}筛选`}
                >
                  <span className="text-accent-ink-muted">{chip.label}</span>
                  <span className="font-semibold">{chip.text}</span>
                  <X className="size-2.5 text-accent-ink-muted group-hover:text-accent-ink" />
                </button>
              ))}
            </div>
          )}

          <div ref={tableRef} className="mt-3 scroll-mt-4 overflow-hidden rounded-[8px] border border-line">
            <div className="hidden grid-cols-[36px_minmax(0,1fr)_220px_52px_52px_64px_72px] items-center gap-3 border-b border-line bg-subtle-soft px-3 py-2 text-[9px] font-semibold text-faint md:grid">
              <span />
              <span>采样名</span>
              <span>波形</span>
              <span>时长</span>
              <span>调性</span>
              <span>速度</span>
              <span />
            </div>

            {pagedSamples.map((sample) => {
              const active = currentSound?.id === sample.id;
              const liked = favorites.includes(sample.id);
              const ownedRow = downloadedSet.has(sample.id);
              const lockedRow = !sample.free && !sample.uploaded && !ownedRow && (!isMember || remainingTimes <= 0);
              return (
                <div
                  key={sample.id}
                  onClick={() => playSample(sample)}
                  className={`group grid cursor-pointer grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-2 border-b border-line-soft px-2.5 py-2.5 transition-colors last:border-b-0 md:grid-cols-[36px_minmax(0,1fr)_220px_52px_52px_64px_72px] md:gap-3 md:px-3 ${
                    active ? "bg-accent-soft" : "hover:bg-subtle-soft"
                  }`}
                >
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      playSample(sample);
                    }}
                    aria-label={active && isPlaying ? "暂停采样" : "试听采样"}
                    className={`flex h-7 w-7 items-center justify-center rounded-full ${
                      active ? "bg-accent text-white" : "bg-subtle text-mid group-hover:bg-accent group-hover:text-white"
                    }`}
                  >
                    {active && isPlaying ? <Pause className="size-3" fill="currentColor" /> : <Play className="ml-0.5 size-3" fill="currentColor" />}
                  </button>

                  <div className="min-w-0">
                    <p className={`truncate text-[12px] font-medium ${active ? "text-accent-ink" : "text-soft"}`}>{sample.title}</p>
                    <p className="mt-0.5 truncate text-[9px] text-faint">
                      {sample.type} ·{" "}
                      <span
                        className={sample.instrument && sample.instrument !== UNCLASSIFIED ? "text-muted" : "text-fainter"}
                        title={sample.instrumentNote || (sample.instrumentManual ? "管理员手动指定" : "根据文件名识别")}
                      >
                        {sample.instrument || UNCLASSIFIED}
                      </span>
                      {sample.free ? <span className="ml-1.5 text-accent-ink">免费</span> : null}
                    </p>
                  </div>

                  <div className="hidden h-9 text-soft md:block">
                    <WaveBars active={active && isPlaying} bars={56} peaks={sample.waveform} />
                  </div>
                  <span className="hidden text-[10px] text-muted md:block">{duration(sample.length)}</span>
                  <span className="hidden truncate text-[10px] text-muted md:block">{sample.key || "—"}</span>
                  <span className="hidden text-[10px] text-muted md:block">{sample.bpm ? `${sample.bpm}` : "—"}</span>

                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleFavorite(sample.id);
                      }}
                      aria-label={liked ? "取消收藏" : "收藏采样"}
                      aria-pressed={liked}
                      className={`flex h-6 w-6 items-center justify-center rounded-[4px] transition duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink/60 ${
                        liked ? "text-pink" : "text-faint hover:text-ink"
                      }`}
                    >
                      <Heart className="size-3.5" fill={liked ? "currentColor" : "none"} />
                    </button>
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        void download(sample);
                      }}
                      aria-label={
                        ownedRow
                          ? "重新下载采样"
                          : lockedRow
                            ? "本月额度不足，查看原因"
                            : sample.free || sample.uploaded
                              ? "下载采样"
                              : "下载采样（扣 1 次额度）"
                      }
                      title={
                        lockedRow
                          ? `本月额度已用完，${quota?.nextResetLabel ?? "下月 1 日"}恢复 45 次`
                          : ownedRow
                            ? "已下载，可随时重新下载，不扣次数"
                            : undefined
                      }
                      className={`flex h-6 w-6 items-center justify-center rounded-[4px] ${
                        lockedRow ? "text-fainter" : "text-faint hover:text-ink"
                      }`}
                    >
                      {lockedRow ? <Lock className="size-3.5" /> : <Download className="size-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {visible.length > 0 && (
            <div className="mt-3 flex flex-col gap-2.5 rounded-[8px] border border-line bg-subtle-soft px-3 py-2.5 text-[11px] text-muted sm:flex-row sm:items-center sm:justify-between">
              <span>
                第 <b className="font-semibold text-ink">{currentPage}</b> / {totalPages} 页，共 {visible.length} 条
              </span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex items-center gap-1.5" role="group" aria-label="每页条数">
                  <span className="text-faint">每页</span>
                  {PAGE_SIZES.map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => changePageSize(size)}
                      aria-pressed={pageSize === size}
                      className={`h-7 min-w-7 rounded-[5px] border px-2 text-[11px] font-semibold transition-colors ${
                        pageSize === size
                          ? "border-accent bg-accent-soft text-accent-ink"
                          : "border-line-strong bg-card text-soft hover:border-line-hover"
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
                <nav className="flex items-center gap-1" aria-label="采样分页">
                  <button
                    type="button"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage <= 1}
                    className="flex h-7 items-center gap-0.5 rounded-[5px] border border-line-strong bg-card px-2 text-[11px] text-soft transition-colors hover:border-line-hover disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="size-3.5" />
                    上一页
                  </button>
                  {pageItems(currentPage, totalPages).map((item, index) =>
                    item === "gap" ? (
                      <span key={`gap-${index}`} className="px-1 text-faint">
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => goToPage(item)}
                        aria-current={item === currentPage ? "page" : undefined}
                        aria-label={`第 ${item} 页`}
                        className={`h-7 min-w-7 rounded-[5px] border px-1.5 text-[11px] font-semibold transition-colors ${
                          item === currentPage
                            ? "border-accent bg-accent-soft text-accent-ink"
                            : "border-line-strong bg-card text-soft hover:border-line-hover"
                        }`}
                      >
                        {item}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage >= totalPages}
                    className="flex h-7 items-center gap-0.5 rounded-[5px] border border-line-strong bg-card px-2 text-[11px] text-soft transition-colors hover:border-line-hover disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    下一页
                    <ChevronRight className="size-3.5" />
                  </button>
                </nav>
              </div>
            </div>
          )}

          {visible.length === 0 && (
            <div className="rounded-[8px] border border-dashed border-line-strong py-12 text-center">
              <p className="text-[12px] text-mid">当前筛选下还没有采样</p>
              <button onClick={resetFilters} className="mt-3 text-[10px] font-semibold text-accent-ink">
                清空筛选
              </button>
            </div>
          )}
        </div>
      </div>

      {packDialogOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={() => (packBusy ? undefined : setPackDialogOpen(false))}
          role="dialog"
          aria-modal="true"
          aria-label="确认整包下载"
        >
          <div className="w-full max-w-[420px] rounded-[14px] bg-card p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-ink">
                  <Download className="size-3" />
                  整包下载
                </span>
                <h2 className="mt-2 text-[20px] font-bold leading-tight">确认下载「{title}」</h2>
              </div>
              <button
                onClick={() => setPackDialogOpen(false)}
                disabled={packBusy}
                aria-label="关闭"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-subtle-soft disabled:opacity-40"
              >
                <X className="size-4" />
              </button>
            </div>

            <dl className="mt-4 space-y-2 rounded-[10px] bg-subtle-soft p-3 text-[12.5px]">
              <div className="flex justify-between">
                <dt className="text-muted">包内采样</dt>
                <dd>{samples.length} 条</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">已有 / 免费</dt>
                <dd>{ownedCount} 条</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">本次计费</dt>
                <dd>{newChargeable.length} 条</dd>
              </div>
              <div className="flex justify-between border-t border-line pt-2 font-semibold">
                <dt>本次扣除</dt>
                <dd className={packAffordable ? "text-accent-ink" : "text-warn"}>
                  {newChargeable.length === 0 ? "0 次（已全部拥有）" : `${packCostTimes} 次额度`}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">下载后剩余</dt>
                <dd>{Math.max(0, remainingTimes - packCostTimes)} 次</dd>
              </div>
            </dl>

            <p className="mt-2 text-[11px] leading-relaxed text-faint">
              整包按包内新增条数 × 0.7 四舍五入扣减；已拥有或免费采样不重复扣次数。</p>
            {packError && <p className="mt-2 text-[12px] leading-relaxed text-danger">{packError}</p>}

            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setPackDialogOpen(false)}
                disabled={packBusy}
                className="btn btn-line h-10 flex-1 disabled:opacity-40"
              >
                取消
              </button>
              <button
                onClick={() => void confirmPackDownload()}
                disabled={packBusy || !packAffordable}
                className="btn btn-coral h-10 flex-1 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {packBusy ? "准备下载…" : newChargeable.length === 0 ? "确认下载" : `确认下载 · 扣 ${packCostTimes} 次`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

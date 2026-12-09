"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, RefreshCw, Save, Search } from "lucide-react";
import { INSTRUMENT_LABELS, UNCLASSIFIED, classifyInstrumentFromName, isKnownInstrument, isNonTonalInstrument } from "@/lib/instruments";
import { writeManifest } from "@/lib/client-manifest";
import { friendlyUploadError } from "@/lib/client-files";
import { AdminBadge } from "@/components/AdminBadge";

interface Row {
  id: string;
  title: string;
  pack: string;
  key?: string;
  keyConfidence?: number;
  keyManual?: boolean;
  instrument?: string;
  instrumentConfidence?: number;
  instrumentManual?: boolean;
  instrumentNote?: string;
  [key: string]: unknown;
}

type Busy = "" | "loading" | "backfilling" | "saving";

type StatusFilter = "all" | "unclassified" | "classified" | "manual";

/** 单次渲染的行数：一个大包展开后按批追加，避免一次挂载几百行 */
const ROWS_PER_BATCH = 100;
const UNNAMED_PACK = "未命名采样包";

function packNameOf(row: Row): string {
  return String(row.pack ?? "").trim() || UNNAMED_PACK;
}

function matchesStatus(row: Row, filter: StatusFilter): boolean {
  switch (filter) {
    case "unclassified":
      return !row.instrument || row.instrument === UNCLASSIFIED;
    case "classified":
      return Boolean(row.instrument && row.instrument !== UNCLASSIFIED);
    case "manual":
      return Boolean(row.instrumentManual);
    default:
      return true;
  }
}

function toggleInSet(current: Set<string>, value: string): Set<string> {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function confidenceText(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

function needsClassification(row: Row): boolean {
  if (row.instrumentManual) return false;
  if (isKnownInstrument(row.instrument)) return false;
  return Boolean(classifyInstrumentFromName(row.title));
}

function hasKey(row: Row): boolean {
  return Boolean(String(row.key ?? "").trim());
}

/** 与后端规则一致：只补空调性，手动改过或鼓组/打击乐/FX 不参与 */
function needsKey(row: Row): boolean {
  if (row.keyManual || hasKey(row)) return false;
  const instrument = isKnownInstrument(row.instrument) ? row.instrument : classifyInstrumentFromName(row.title);
  return !isNonTonalInstrument(instrument);
}

function needsWork(row: Row): boolean {
  return needsClassification(row) || needsKey(row);
}

/** 管理员校正乐器分类：按文件名识别 + 手动覆盖，结果写回云存储清单 */
export function InstrumentAdmin() {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<Busy>("loading");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  /** 无筛选时用户手动展开的采样包 */
  const [expandedPacks, setExpandedPacks] = useState<Set<string>>(new Set());
  /** 筛选命中时被用户临时收起的采样包，筛选条件变化后清空 */
  const [collapsedMatches, setCollapsedMatches] = useState<Set<string>>(new Set());
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setBusy("loading");
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/samples", { cache: "no-store" });
      const payload = (await response.json()) as { samples?: Row[] };
      setRows(Array.isArray(payload.samples) ? payload.samples : []);
      setDirty(false);
    } catch (caught) {
      setError(friendlyUploadError(caught));
    } finally {
      setBusy("");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = useMemo(() => {
    let classified = 0;
    let unclassified = 0;
    let manual = 0;
    const packs = new Set<string>();
    for (const row of rows) {
      packs.add(packNameOf(row));
      if (row.instrumentManual) manual += 1;
      if (!row.instrument || row.instrument === UNCLASSIFIED) unclassified += 1;
      else classified += 1;
    }
    return { total: rows.length, classified, unclassified, manual, packs: packs.size };
  }, [rows]);

  const distribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const label = row.instrument || UNCLASSIFIED;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...INSTRUMENT_LABELS, UNCLASSIFIED]
      .filter((label) => (counts.get(label) ?? 0) > 0)
      .map((label) => `${label} ${counts.get(label)}`);
  }, [rows]);

  const pendingIds = useMemo(() => rows.filter(needsWork).map((row) => row.id), [rows]);

  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const row of rows) {
      const pack = packNameOf(row);
      const list = map.get(pack);
      if (list) list.push(row);
      else map.set(pack, [row]);
    }
    return [...map.entries()]
      .map(([pack, packRows]) => ({
        pack,
        rows: packRows,
        total: packRows.length,
        unclassified: packRows.filter((row) => !row.instrument || row.instrument === UNCLASSIFIED).length,
      }))
      .sort((a, b) => a.pack.localeCompare(b.pack, "zh-Hans-CN", { numeric: true, sensitivity: "base" }));
  }, [rows]);

  const trimmedQuery = query.trim().toLowerCase();
  const filterActive = trimmedQuery.length > 0 || statusFilter !== "all";

  /** 筛选激活时只保留有命中的包，并只渲染命中的行 */
  const visibleGroups = useMemo(() => {
    if (!filterActive) return groups.map((group) => ({ group, rows: group.rows }));
    return groups.flatMap((group) => {
      const packHit = trimmedQuery.length > 0 && group.pack.toLowerCase().includes(trimmedQuery);
      const matched = group.rows.filter((row) => {
        if (!matchesStatus(row, statusFilter)) return false;
        if (!trimmedQuery || packHit) return true;
        return [row.title, row.instrument, row.key].some((value) =>
          String(value ?? "").toLowerCase().includes(trimmedQuery),
        );
      });
      return matched.length > 0 ? [{ group, rows: matched }] : [];
    });
  }, [filterActive, groups, statusFilter, trimmedQuery]);

  const matchedCount = useMemo(
    () => visibleGroups.reduce((sum, item) => sum + item.rows.length, 0),
    [visibleGroups],
  );

  /** 筛选命中时默认展开；无筛选时按用户手动展开状态 */
  const isPackExpanded = (pack: string) =>
    filterActive ? !collapsedMatches.has(pack) : expandedPacks.has(pack);

  const resetBrowseState = () => {
    setCollapsedMatches(new Set());
    setVisibleCounts({});
  };

  const togglePack = (pack: string) => {
    if (filterActive) setCollapsedMatches((current) => toggleInSet(current, pack));
    else setExpandedPacks((current) => toggleInSet(current, pack));
  };

  const showMoreRows = (pack: string, current: number) => {
    setVisibleCounts((counts) => ({ ...counts, [pack]: current + ROWS_PER_BATCH }));
  };

  const backfill = async () => {
    if (pendingIds.length === 0) {
      setMessage("所有采样的分类和调性都已补齐，无需处理。");
      return;
    }
    setBusy("backfilling");
    setError("");
    setMessage("");
    const byId = new Map(rows.map((row) => [row.id, row]));
    const failures: string[] = [];
    let updated = 0;
    let keyFilled = 0;
    let keyLowConfidence = 0;
    let keyNonTonal = 0;

    try {
      for (let index = 0; index < pendingIds.length; index += 4) {
        const batch = pendingIds.slice(index, index + 4);
        setMessage(`正在分析 ${Math.min(index + batch.length, pendingIds.length)}/${pendingIds.length} 条…`);
        const response = await fetch("/api/admin/backfill-instruments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: batch }),
        });
        const payload = (await response.json()) as {
          ok?: boolean;
          error?: string;
          entries?: Array<{
            id: string;
            instrument?: string;
            key?: string;
            keyConfidence?: number;
          }>;
          failed?: Array<{ id: string; title?: string; reason: string }>;
          keyStats?: { filled?: number; lowConfidence?: number; nonTonal?: number };
        };
        if (!response.ok || !payload.ok) throw new Error(payload.error || "补齐分析失败");
        keyFilled += payload.keyStats?.filled ?? 0;
        keyLowConfidence += payload.keyStats?.lowConfidence ?? 0;
        keyNonTonal += payload.keyStats?.nonTonal ?? 0;
        for (const entry of payload.entries ?? []) {
          const existing = byId.get(entry.id);
          if (!existing) continue;
          const next: Row = { ...existing };
          if (entry.instrument !== undefined && !existing.instrumentManual) {
            next.instrument = entry.instrument;
            updated += 1;
          }
          if (entry.key && !existing.keyManual && !hasKey(existing)) {
            next.key = entry.key;
            next.keyConfidence = entry.keyConfidence;
          }
          byId.set(entry.id, next);
        }
        for (const item of payload.failed ?? []) failures.push(`${item.title || item.id}：${item.reason}`);
      }

      const next = rows.map((row) => byId.get(row.id) ?? row);
      setRows(next);
      setDirty(true);
      try {
        await writeManifest(next);
        setDirty(false);
        const keyPart =
          `调性补齐 ${keyFilled} 条` +
          (keyLowConfidence > 0 ? `，${keyLowConfidence} 条因置信度不足跳过` : "") +
          (keyNonTonal > 0 ? `，${keyNonTonal} 条鼓组/打击乐/FX 不识别调性` : "");
        setMessage(
          `已更新 ${updated} 条乐器分类；${keyPart}${failures.length > 0 ? `；${failures.length} 条未能分析：${failures.slice(0, 3).join("；")}` : ""}。`,
        );
      } catch (caught) {
        setMessage(`已分析 ${updated} 条分类、${keyFilled} 条调性，但${friendlyUploadError(caught)}`);
      }
    } catch (caught) {
      setError(friendlyUploadError(caught));
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    setBusy("saving");
    setError("");
    setMessage("");
    try {
      await writeManifest(rows);
      setDirty(false);
      setMessage("分类结果已写入云存储清单。");
    } catch (caught) {
      setError(friendlyUploadError(caught));
    } finally {
      setBusy("");
    }
  };

  const assign = (id: string, value: string) => {
    setRows((current) =>
      current.map((row) =>
        row.id === id
          ? {
              ...row,
              instrument: value,
              instrumentManual: true,
              instrumentNote: value === UNCLASSIFIED ? "管理员手动设为 Unclassified" : "管理员手动指定",
            }
          : row,
      ),
    );
    setDirty(true);
    setMessage("");
  };

  const disabled = busy !== "";

  return (
    <section className="mx-auto max-w-[1100px] px-4 pt-5 md:px-6">
      <div className="rounded-[12px] border border-accent-line bg-accent-softer p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] text-accent-ink">
              乐器分类
              <AdminBadge className="ml-1" />
            </p>
            <h2 className="mt-1 text-[20px] font-bold tracking-[-0.03em]">按文件名识别英文乐器名，可手动校正</h2>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-soft">
              分类只依据采样文件名 / 标题里的英文乐器词（Kick、Snare、HiHat、Clap、Bass、Synth、Vocal、Piano、Guitar、FX 等），识别不到就留空，不猜测。调性优先采用文件名里写明的值，缺失时才用 chroma 匹配补空；鼓组、打击乐、808 与 FX 不识别调性。手动指定的记录不会被自动识别覆盖。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void backfill()}
              disabled={disabled || pendingIds.length === 0}
              title="仅管理员可用"
              className="flex h-9 items-center gap-1.5 rounded-[6px] bg-accent px-3 text-[12px] font-bold text-white hover:bg-accent-strong disabled:opacity-60"
            >
              {busy === "backfilling" ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              <AdminBadge />
              自动补齐（{pendingIds.length}）
            </button>
            <button
              type="button"
              onClick={() => void load()}
              disabled={disabled}
              title="仅管理员可用"
              className="flex h-9 items-center gap-1.5 rounded-[6px] border border-accent-line bg-card px-3 text-[12px] font-semibold text-accent-ink hover:border-accent disabled:opacity-60"
            >
              {busy === "loading" ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              <AdminBadge />
              重新加载
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={disabled || !dirty}
              title="仅管理员可用"
              className="flex h-9 items-center gap-1.5 rounded-[6px] bg-success px-3 text-[12px] font-bold text-white hover:bg-success-hover disabled:opacity-60"
            >
              {busy === "saving" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              <AdminBadge />
              保存{dirty ? " *" : ""}
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-soft">
          <span>共 <b className="text-ink">{summary.total}</b> 条</span>
          <span>共 <b className="text-ink">{summary.packs}</b> 个采样包</span>
          <span>已分类 <b className="text-ink">{summary.classified}</b></span>
          <span>未分类 <b className="text-ink">{summary.unclassified}</b></span>
          <span>手动指定 <b className="text-ink">{summary.manual}</b></span>
        </div>
        {distribution.length > 0 && (
          <p className="mt-1 text-[10px] text-muted">分布：{distribution.join(" · ")}</p>
        )}

        {message && <p className="mt-2 text-[11px] font-semibold text-success-ink">{message}</p>}
        {error && <p className="mt-2 text-[11px] font-semibold text-danger-strong">{error}</p>}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                resetBrowseState();
              }}
              placeholder="搜索采样名、采样包、分类或调性"
              className="h-8 w-full rounded-[6px] border border-line-strong bg-card pl-7 pr-2 text-[11px] text-soft outline-none placeholder:text-faint focus:border-accent"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as StatusFilter);
              resetBrowseState();
            }}
            className="h-8 rounded-[6px] border border-line-strong bg-card px-2 text-[11px] text-soft outline-none focus:border-accent"
          >
            <option value="all">全部状态</option>
            <option value="unclassified">未分类</option>
            <option value="classified">已分类</option>
            <option value="manual">手动指定</option>
          </select>
          {filterActive && (
            <span className="text-[11px] text-muted">
              命中 <b className="text-ink">{matchedCount}</b> 条 · {visibleGroups.length} 个包
            </span>
          )}
          {filterActive && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setStatusFilter("all");
                resetBrowseState();
              }}
              className="text-[11px] font-semibold text-accent-ink hover:underline"
            >
              清除筛选
            </button>
          )}
        </div>

        <div className="mt-3 max-h-[420px] overflow-y-auto rounded-[8px] border border-accent-line bg-card">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 z-10 bg-accent-softer text-[10px] text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">采样名</th>
                <th className="px-3 py-2 font-semibold">当前分类</th>
                <th className="px-3 py-2 font-semibold">调性</th>
                <th className="px-3 py-2 font-semibold">调性置信度</th>
                <th className="px-3 py-2 font-semibold">手动校正</th>
              </tr>
            </thead>
            <tbody>
              {visibleGroups.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-[11px] text-faint">
                    {rows.length === 0
                      ? busy === "loading"
                        ? "正在加载采样清单…"
                        : "暂无采样记录"
                      : "没有匹配的采样，试试调整搜索或筛选。"}
                  </td>
                </tr>
              )}
              {visibleGroups.map(({ group, rows: groupRows }) => {
                const expanded = isPackExpanded(group.pack);
                const limit = visibleCounts[group.pack] ?? ROWS_PER_BATCH;
                const shownRows = expanded ? groupRows.slice(0, limit) : [];
                const remaining = groupRows.length - shownRows.length;
                return (
                  <Fragment key={group.pack}>
                    <tr className={expanded ? "border-t border-line-soft bg-accent-softer" : "border-t border-line-soft"}>
                      <td colSpan={5} className="p-0">
                        <button
                          type="button"
                          onClick={() => togglePack(group.pack)}
                          aria-expanded={expanded}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-subtle-soft"
                        >
                          {expanded ? (
                            <ChevronDown className="size-3.5 shrink-0 text-muted" />
                          ) : (
                            <ChevronRight className="size-3.5 shrink-0 text-muted" />
                          )}
                          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink" title={group.pack}>
                            {group.pack}
                          </span>
                          <span className="shrink-0 rounded-full border border-line-soft bg-card px-2 py-0.5 text-[10px] text-muted">
                            {group.total} 条
                          </span>
                          {group.unclassified > 0 ? (
                            <span className="shrink-0 rounded-full bg-danger-soft px-2 py-0.5 text-[10px] font-semibold text-danger-strong">
                              未分类 {group.unclassified}
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-[10px] font-semibold text-success-ink">
                              已完成
                            </span>
                          )}
                          {filterActive && (
                            <span className="shrink-0 text-[10px] font-semibold text-accent-ink">
                              命中 {groupRows.length} 条
                            </span>
                          )}
                        </button>
                      </td>
                    </tr>
                    {shownRows.map((row) => (
                      <tr key={row.id} className="border-t border-line-soft">
                        <td className="max-w-[280px] truncate px-3 py-1.5 text-soft" title={row.title}>{row.title}</td>
                        <td className="px-3 py-1.5">
                          <span className={row.instrument && row.instrument !== UNCLASSIFIED ? "text-ink" : "text-faint"}>
                            {row.instrument || UNCLASSIFIED}
                          </span>
                          {row.instrumentManual && <span className="ml-1 text-[9px] font-semibold text-accent-ink">手动</span>}
                        </td>
                        <td className="px-3 py-1.5">
                          <span className={hasKey(row) ? "text-ink" : "text-faint"}>{hasKey(row) ? row.key : "—"}</span>
                          {row.keyManual && <span className="ml-1 text-[9px] font-semibold text-accent-ink">手动</span>}
                        </td>
                        <td className="px-3 py-1.5 text-muted">{hasKey(row) ? confidenceText(row.keyConfidence) : "—"}</td>
                        <td className="px-3 py-1.5">
                          <select
                            value={row.instrument || UNCLASSIFIED}
                            onChange={(event) => assign(row.id, event.target.value)}
                            disabled={disabled}
                            className="h-7 rounded-[5px] border border-line-strong bg-card px-1.5 text-[11px] text-soft outline-none focus:border-accent disabled:opacity-60"
                          >
                            <option value={UNCLASSIFIED}>{UNCLASSIFIED}</option>
                            {INSTRUMENT_LABELS.map((label) => (
                              <option key={label} value={label}>{label}</option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                    {expanded && remaining > 0 && (
                      <tr className="border-t border-line-soft bg-accent-softer">
                        <td colSpan={5} className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => showMoreRows(group.pack, limit)}
                            className="text-[11px] font-semibold text-accent-ink hover:underline"
                          >
                            再显示 {Math.min(ROWS_PER_BATCH, remaining)} 条（该包剩余 {remaining} 条）
                          </button>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

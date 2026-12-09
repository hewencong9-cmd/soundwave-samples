import type { ImportedSample } from "@/lib/import-store";

/** 管理员整包改字段时允许一次改写的字段；目前只有风格和免费/会员 */
export type PackFieldPatch = Partial<Pick<ImportedSample, "genre" | "free">>;

function valueKey(value: unknown): string {
  const text = JSON.stringify(value);
  return text === undefined ? "undefined" : text;
}

/**
 * 写回前 / 回读后的字段核对：
 * - 总条数不变；
 * - 目标包内每条记录只有 patch 里的字段变成目标值；
 * - 其他包的所有记录必须逐字段完全一致。
 */
export function matchesPatch(
  before: ImportedSample[],
  after: ImportedSample[],
  pack: string,
  patch: PackFieldPatch
): boolean {
  if (before.length !== after.length) return false;
  const patchRecord = patch as Record<string, unknown>;
  const patchKeys = Object.keys(patchRecord);

  for (let index = 0; index < before.length; index += 1) {
    const prev = before[index];
    const next = after[index];
    if (!prev || !next) return false;

    const prevRecord = prev as unknown as Record<string, unknown>;
    const nextRecord = next as unknown as Record<string, unknown>;

    if (prev.pack !== pack) {
      if (valueKey(prev) !== valueKey(next)) return false;
      continue;
    }

    const keys = new Set([...Object.keys(prevRecord), ...Object.keys(nextRecord)]);
    for (const key of keys) {
      if (patchKeys.includes(key)) continue;
      if (valueKey(prevRecord[key]) !== valueKey(nextRecord[key])) return false;
    }
    for (const key of patchKeys) {
      if (valueKey(nextRecord[key]) !== valueKey(patchRecord[key])) return false;
    }
  }

  return true;
}

/** 改名回读核对：目标包全部记录的 pack 换成新名字，其余包与其余字段逐字段不变 */
export function matchesRename(
  before: ImportedSample[],
  after: ImportedSample[],
  pack: string,
  newName: string
): boolean {
  if (before.length !== after.length) return false;

  for (let index = 0; index < before.length; index += 1) {
    const prev = before[index];
    const next = after[index];
    if (!prev || !next) return false;

    const prevRecord = prev as unknown as Record<string, unknown>;
    const nextRecord = next as unknown as Record<string, unknown>;
    const expected = prev.pack === pack ? { ...prevRecord, pack: newName } : prevRecord;
    if (valueKey(expected) !== valueKey(nextRecord)) return false;
  }

  return true;
}

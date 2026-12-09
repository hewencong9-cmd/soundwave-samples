/** 整包预览识别规则：关键字、包名相似、异常时长 */

/** 取文件名（不含目录与扩展名） */
export function baseNameOf(value: string): string {
  return (value.split("/").pop() || value).replace(/\.[^.]+$/, "");
}

/** 通用整包预览命名：demo / preview / 试听 */
export function isPreviewKeyword(name: string): boolean {
  const base = baseNameOf(name);
  return /(^|[^a-z])(demo|preview)([^a-z]|$)/i.test(base) || base.includes("试听");
}

/** 去空格 / 标点 / 大小写，用于比较文件名与包名 */
export function normalizeMatchText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** 是否位于包根目录（不在 KIT 等子目录里） */
export function isRootLevelFile(name: string): boolean {
  return !name.includes("/");
}

/** 根目录文件与包名去空格/标点/大小写后互相包含 */
export function isPackNameMatch(fileName: string, packName: string): boolean {
  const file = normalizeMatchText(baseNameOf(fileName));
  const pack = normalizeMatchText(packName);
  if (file.length < 3 || pack.length < 3) return false;
  return file.includes(pack) || pack.includes(file);
}

/**
 * 在候选音频里挑出唯一的整包预览：
 * 1. 与包名同名（根目录）优先；
 * 2. 其次只认文件名含 demo / preview / 试听 的音频。
 * 不再按「最长音频」兜底，避免正常采样被误当成试听移出列表。
 * 返回下标，-1 表示没有候选。
 */
export function pickPackPreviewIndex(names: string[], _durations: number[], packName: string): number {
  const named = names.findIndex((name) => isRootLevelFile(name) && isPackNameMatch(name, packName));
  if (named >= 0) return named;
  return names.findIndex((name) => isPreviewKeyword(name));
}

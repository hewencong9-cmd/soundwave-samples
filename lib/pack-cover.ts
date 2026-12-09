/** 通用回退封面：历史分批导入的数据里，部分记录仍可能是这张图 */
export const FALLBACK_PACK_COVER = "/assets/cover-lofi.jpg";

type CoverItem = { imageUrl?: string };

function isFallbackCover(url: string | undefined): boolean {
  return !url || url.includes(FALLBACK_PACK_COVER);
}

/** 统一包封面取值：优先包内非回退图，其次任意 imageUrl，最后通用回退图 */
export function resolvePackCover(list: CoverItem[]): string {
  const own = list.find((item) => item.imageUrl && !isFallbackCover(item.imageUrl));
  if (own?.imageUrl) return own.imageUrl;
  const any = list.find((item) => Boolean(item.imageUrl));
  return any?.imageUrl ?? FALLBACK_PACK_COVER;
}

/**
 * 把包封面写回该包每条记录，保证列表卡片、包详情、播放区、下载弹窗取到同一张图。
 * 只改返回结果，不写回存储。
 */
export function normalizePackCovers<T extends CoverItem & { pack?: string }>(list: T[]): T[] {
  const covers = new Map<string, string>();
  for (const item of list) {
    if (!item.pack || !item.imageUrl) continue;
    const current = covers.get(item.pack);
    if (!current || (isFallbackCover(current) && !isFallbackCover(item.imageUrl))) {
      covers.set(item.pack, item.imageUrl);
    }
  }
  return list.map((item) => {
    if (!item.pack) return item;
    const cover = covers.get(item.pack);
    return cover && cover !== item.imageUrl ? { ...item, imageUrl: cover } : item;
  });
}

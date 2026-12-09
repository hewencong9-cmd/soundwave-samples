"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 用 Audio 预加载元数据探测包预览音频是否真的可播放。
 * 返回 url -> 是否可用；未探测完成或探测失败的 url 都视为不可用。
 */
export function usePackPreviewAvailability(urls: string[]): Record<string, boolean> {
  const [available, setAvailable] = useState<Record<string, boolean>>({});
  const probed = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const pending = urls.filter((url) => !probed.current.has(url));
    pending.forEach((url) => probed.current.add(url));

    const probe = (url: string) =>
      new Promise<boolean>((resolve) => {
        const audio = new Audio();
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          audio.onloadedmetadata = null;
          audio.onerror = null;
          audio.src = "";
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), 8000);
        audio.preload = "metadata";
        audio.onloadedmetadata = () => finish(true);
        audio.onerror = () => finish(false);
        audio.src = url;
      });

    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, pending.length) }, async () => {
      for (;;) {
        if (cancelled) return;
        const index = cursor;
        cursor += 1;
        if (index >= pending.length) return;
        const url = pending[index];
        const ok = await probe(url);
        if (cancelled) return;
        setAvailable((current) => ({ ...current, [url]: ok }));
      }
    });
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [urls]);

  return available;
}

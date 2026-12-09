"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { Music2 } from "lucide-react";
import { FALLBACK_PACK_COVER } from "@/lib/pack-cover";

interface CoverImageProps {
  src?: string | null;
  alt: string;
  sizes?: string;
  className?: string;
  iconClassName?: string;
}

/**
 * 封面图：
 * - 真实地址未就绪（为空或仍是历史回退图）时只保留背景色，不画占位封面，避免刷新时「占位 → 真图」两帧跳变；
 * - 真图加载完成后仅做透明度淡入，不加缩放/位移动画；
 * - 加载失败时用低对比度音乐图标兜底，避免破图露出 alt 文字。
 */
export function CoverImage({ src, alt, sizes, className = "", iconClassName = "size-8" }: CoverImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  const usableSrc = src && src !== FALLBACK_PACK_COVER ? src : null;

  useEffect(() => {
    setFailedSrc(null);
    setLoadedSrc(null);
  }, [usableSrc]);

  // 图片可能在 hydration 前就已经加载完成，此时不会再触发 onLoad，需要主动补一次状态
  const imageRef = useCallback(
    (node: HTMLImageElement | null) => {
      if (!node || !usableSrc || !node.complete) return;
      if (node.naturalWidth > 0) setLoadedSrc(usableSrc);
      else setFailedSrc(usableSrc);
    },
    [usableSrc],
  );

  if (!usableSrc) {
    return <span aria-hidden="true" className="block h-full w-full bg-subtle" />;
  }

  if (failedSrc === usableSrc) {
    return (
      <span aria-hidden="true" className="flex h-full w-full items-center justify-center bg-subtle text-fainter">
        <Music2 className={iconClassName} />
      </span>
    );
  }

  return (
    <span
      className={`block h-full w-full transition-opacity duration-300 ease-out ${
        loadedSrc === usableSrc ? "opacity-100" : "opacity-0"
      }`}
    >
      <Image
        ref={imageRef}
        src={usableSrc}
        alt={alt}
        fill
        sizes={sizes}
        className={className}
        onLoad={() => setLoadedSrc(usableSrc)}
        onError={() => setFailedSrc(usableSrc)}
      />
    </span>
  );
}

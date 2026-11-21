import type { Sound } from "@/stores/playerStore";
import { generatedSamples } from "@/lib/samples.generated";

export interface Sample extends Sound {
  genre: string;
  price: number;
  downloads: string;
  description: string;
  featured?: boolean;
  free?: boolean;
  uploaded?: boolean;
  createdAt?: string;
  waveform?: number[];
}

export const genres = [
  "全部",
  "低保真",
  "嘻哈",
  "陷阱",
  "浩室",
  "氛围",
  "鼓组",
  "键盘",
  "人声",
  "贝斯",
] as const;

export type Genre = (typeof genres)[number];

export const samples: Sample[] = [...generatedSamples];

const packTitles = Array.from(new Set(samples.map((sample) => sample.pack)));

export const samplePacks = packTitles.map((title, index) => {
  const list = samples.filter((sample) => sample.pack === title);
  const first = list[0];
  return {
    slug: `pack-${index + 1}`,
    title,
    tag: first.genre,
    bpm: first.bpm ? `每分钟 ${first.bpm} 拍` : "氛围 / 纹理",
    image: first.imageUrl ?? "/assets/cover-lofi.jpg",
    description: `${title} · ${list.length} 段${first.genre}采样，可直接试听。`,
    count: list.length,
  };
});

export const previewSounds: Sound[] = samples.slice(0, 4).map((sample) => ({
  id: sample.id,
  title: sample.title,
  pack: sample.pack,
  type: sample.type,
  bpm: sample.bpm,
  key: sample.key,
  tags: sample.tags,
  length: sample.length,
  audioUrl: sample.audioUrl,
  imageUrl: sample.imageUrl,
}));

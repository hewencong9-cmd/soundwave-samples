import type { Sound } from "@/stores/playerStore";
import { generatedSamples } from "@/lib/samples.generated";
import { resolvePackCover } from "@/lib/pack-cover";
import { summarizePackBpm } from "@/lib/bpm";
import { GENRE_LABELS } from "@/lib/genres";

export interface Sample extends Sound {
  genre: string;
  /** 上传时填写的包级 BPM，仅作包级参考 */
  packBpm?: number;
  price: number;
  downloads: string;
  description: string;
  /** 包级介绍文案；为空时使用模板介绍 */
  packDescription?: string;
  /** 包级预览音频地址（demo / preview / 试听） */
  packPreviewUrl?: string;
  /** 包级预览音频文件名 */
  packPreviewName?: string;
  /** 包级 MIDI 附件 zip 地址（整包共用） */
  packMidiUrl?: string;
  /** 包级 MIDI 附件下载文件名 */
  packMidiName?: string;
  /** 包级 MIDI 附件大小（字节） */
  packMidiSize?: number;
  featured?: boolean;
  free?: boolean;
  uploaded?: boolean;
  createdAt?: string;
  waveform?: number[];
  instrument?: string;
  instrumentConfidence?: number;
  instrumentManual?: boolean;
  instrumentNote?: string;
  keyConfidence?: number;
  keyManual?: boolean;
  previousImageUrl?: string;
}

export const genres = ["全部", ...GENRE_LABELS] as const;

export type Genre = (typeof genres)[number];

export const samples: Sample[] = [...generatedSamples];

const packTitles = Array.from(new Set(samples.map((sample) => sample.pack)));

export const samplePacks = packTitles.map((title, index) => {
  const list = samples.filter((sample) => sample.pack === title);
  const first = list[0];
  const bpmSummary = summarizePackBpm(list);
  return {
    slug: `pack-${index + 1}`,
    title,
    tag: first.genre,
    bpm: bpmSummary
      ? bpmSummary === "多速度"
        ? "多速度"
        : `每分钟 ${bpmSummary} 拍`
      : "—",
    image: resolvePackCover(list),
    description: first.packDescription?.trim() || `${title} · ${list.length} 段 ${first.genre} 风格采样，可直接试听。`,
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

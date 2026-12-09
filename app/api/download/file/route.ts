import { Zip, ZipPassThrough } from "fflate";
import { NextRequest, NextResponse } from "next/server";
import { verifyDownloadToken } from "@/lib/download-token";
import {
  audioContentType,
  audioExtOf,
  findPackSamples,
  findSampleById,
  packDownloadName,
  readSampleAudio,
  sampleDownloadName,
} from "@/lib/download-catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function attachment(filename: string, fallbackExt: string): string {
  return `attachment; filename="sample${fallbackExt}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** 读取包级 MIDI zip 原始字节：云端直接回源，逐文件模式走本站相对地址 */
async function readBinary(url: string, base: string): Promise<Uint8Array | null> {
  try {
    const target = new URL(url, base);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const response = await fetch(target, { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

function zipStreamResponse(samples: Awaited<ReturnType<typeof findPackSamples>>, packName: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const zip = new Zip((error, chunk, final) => {
        if (error) {
          controller.error(error);
          return;
        }
        if (chunk && chunk.length > 0) controller.enqueue(chunk);
        if (final) controller.close();
      });

      try {
        for (const sample of samples) {
          const data = await readSampleAudio(sample);
          if (!data) continue;
          const entry = new ZipPassThrough(sampleDownloadName(sample));
          zip.add(entry);
          entry.push(data, true);
        }
        zip.end();
      } catch (error) {
        controller.error(error);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": attachment(packDownloadName(packName), ".zip"),
      "Cache-Control": "private, no-store",
    },
  });
}

export async function GET(request: NextRequest) {
  const token = verifyDownloadToken(request.nextUrl.searchParams.get("token"));
  if (!token) {
    return NextResponse.json({ error: "下载链接已失效，请重新下载" }, { status: 403 });
  }

  if (token.k === "sample") {
    if (!token.id) return NextResponse.json({ error: "下载链接无效" }, { status: 400 });
    const sample = await findSampleById(token.id);
    if (!sample) return NextResponse.json({ error: "采样不存在" }, { status: 404 });

    const data = await readSampleAudio(sample);
    if (!data) return NextResponse.json({ error: "音频文件缺失" }, { status: 404 });

    const ext = audioExtOf(sample.audioUrl);
    return new Response(data as unknown as BodyInit, {
      headers: {
        "Content-Type": audioContentType(ext),
        "Content-Length": String(data.byteLength),
        "Content-Disposition": attachment(sampleDownloadName(sample), ext),
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (token.k === "midi") {
    if (!token.p) return NextResponse.json({ error: "下载链接无效" }, { status: 400 });
    const samples = await findPackSamples(token.p);
    const midi = samples.find((sample) => Boolean(sample.packMidiUrl));
    if (!midi?.packMidiUrl) return NextResponse.json({ error: "MIDI 包不存在" }, { status: 404 });

    const data = await readBinary(midi.packMidiUrl, request.url);
    if (!data) return NextResponse.json({ error: "MIDI 包文件缺失" }, { status: 404 });

    const name = midi.packMidiName?.trim() || `${token.p} MIDI.zip`;
    return new Response(data as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(data.byteLength),
        "Content-Disposition": attachment(name, ".zip"),
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (!token.p) return NextResponse.json({ error: "下载链接无效" }, { status: 400 });
  const samples = await findPackSamples(token.p);
  if (samples.length === 0) return NextResponse.json({ error: "采样包不存在" }, { status: 404 });

  return zipStreamResponse(samples, token.p);
}

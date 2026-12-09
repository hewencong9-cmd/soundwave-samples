import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMp3 } from "./mp3.ts";
import { classifyInstrumentForImport } from "./instrument-audio.ts";
import { resolveInstrumentWithAudio } from "./instruments.ts";

/** 构造 20 个合法的 MPEG1 Layer III 静音帧，避免测试依赖外部音频文件。 */
function syntheticMp3() {
  const frameLength = 417; // 128kbps / 44.1kHz
  const frame = Buffer.alloc(frameLength);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0x64;
  return Buffer.concat(Array.from({ length: 20 }, () => frame));
}

test("MP3 解码出的 PCM 能进入乐器分类，并遵守鼓循环上下文", async () => {
  const analysis = await analyzeMp3(syntheticMp3());
  assert.ok(analysis, "MP3 应该能解码");
  assert.ok(analysis.pcm, "MP3 解码结果应包含 PCM");
  assert.ok(analysis.pcm.samples.length > 0, "PCM 样本不能为空");

  // 静音 MP3 的音频分类置信度很低，但应证明 PCM 分支确实被执行（confidence > 0）
  const fromPcm = classifyInstrumentForImport("Samples", "loop 01", analysis.pcm, 0);
  assert.ok(fromPcm.confidence > 0, "PCM 应进入音频分类器");

  const audio = { instrument: "Guitar", confidence: 0.7 };
  const generic = resolveInstrumentWithAudio("Samples", "loop 01", audio);
  assert.equal(generic.instrument, "Guitar");
  assert.equal(generic.source, "audio");

  // 目录明确是 Top/Groove 鼓循环时，目录规则优先，音频 Guitar 不采纳
  const dirWins = resolveInstrumentWithAudio(
    "Osaka_Sound_Torii/_(WAVs)_Top_Loops",
    "OSTR_Top_01_80bpm",
    audio,
  );
  assert.equal(dirWins.instrument, "Drums");
  assert.equal(dirWins.source, "dir");

  // 目录为空、但标题上下文是 Top Loop 时，音频 Guitar 被上下文改判为 Drums
  const contextWins = resolveInstrumentWithAudio("Samples", "Top Loop 01", audio);
  assert.equal(contextWins.instrument, "Drums");
  assert.equal(contextWins.source, "context");

  // 目录/文件名都没有乐器词且没有音频结果时留空
  const blank = resolveInstrumentWithAudio("Samples", "OSTR_Top_01_80bpm", null);
  assert.equal(blank.instrument, "");
  assert.equal(blank.source, "none");
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  applyAudioInstrumentContext,
  classifyInstrumentFromName,
  classifyInstrumentFromPath,
} from "./instruments.ts";

const ROOT =
  "Osaka.Sound.Torii.Lo.Fi.Beats.(SCENE)-DISCOVER/Osaka_Sound_Torii_Lo-Fi_Beats_(PACK)";
const TOP = `${ROOT}/_(WAVs)_Top_Loops`;
const GROOVE = `${ROOT}/_(WAVs)_Groove_Loops`;

test("目录优先：Top_Loops 直接判 Drums", () => {
  assert.equal(classifyInstrumentFromPath(TOP, "OSTR_Top_01_80bpm"), "Drums");
});

test("目录优先：Groove_Loops 直接判 Drums", () => {
  assert.equal(classifyInstrumentFromPath(GROOVE, "OSTR_Groove_18_80bpm"), "Drums");
});

test("目录命中后文件名不参与覆盖", () => {
  assert.equal(classifyInstrumentFromPath("Pack/Drums", "Kick 01"), "Drums");
});

test("目录为空时文件名命中", () => {
  assert.equal(classifyInstrumentFromPath("", "Kick 01"), "Kick");
});

test("OSTR 纯文件名不命中任何乐器", () => {
  assert.equal(classifyInstrumentFromName("OSTR_Top_01_80bpm"), "");
  assert.equal(classifyInstrumentFromName("OSTR_Groove_08_80bpm"), "");
});

test("同级命中时具体乐器词优先于大类词", () => {
  assert.equal(classifyInstrumentFromPath("Pack/Guitar_Drums", "Kick 01"), "Guitar");
  assert.equal(classifyInstrumentFromName("Guitar Percussion"), "Guitar");
});

test("真正的吉他目录仍归 Guitar", () => {
  assert.equal(classifyInstrumentFromPath("Pack/Guitar_Loops", "Guitar 01"), "Guitar");
});

test("音频 Guitar 在鼓循环上下文改判 Drums", () => {
  assert.equal(applyAudioInstrumentContext("Guitar", TOP, "OSTR_Top_01_80bpm"), "Drums");
  assert.equal(applyAudioInstrumentContext("Guitar", GROOVE, "OSTR_Groove_18_80bpm"), "Drums");
});

test("音频 Guitar 在非鼓上下文保留 Guitar", () => {
  assert.equal(applyAudioInstrumentContext("Guitar", "Pack/Guitar_Loops", "Guitar 01"), "Guitar");
});

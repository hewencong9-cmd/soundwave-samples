/**
 * 生成 SoundWave 演示用循环音频（无需外部音源）。
 * 运行：node scripts/generate-audio.mjs
 * 输出：public/audio/*.wav（44.1kHz / 单声道 / 16bit）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SR = 44100;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, "..", "public", "audio");

/** 固定种子随机数，保证每次生成结果一致 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

class Track {
  constructor(seconds, seed = 7) {
    this.length = Math.ceil(seconds * SR);
    this.data = new Float32Array(this.length);
    this.rng = mulberry32(seed);
  }

  add(t, value) {
    const i = Math.round(t * SR);
    if (i >= 0 && i < this.length) this.data[i] += value;
  }

  noise() {
    return this.rng() * 2 - 1;
  }

  /** 叠加一个逐样本生成的音色 */
  render(t0, duration, fn) {
    const n = Math.floor(duration * SR);
    const start = Math.round(t0 * SR);
    for (let i = 0; i < n; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.length) continue;
      this.data[idx] += fn(i / SR, i);
    }
  }

  /** 软削波 + 归一化 + 首尾淡入淡出 */
  finish(peak = 0.92) {
    let max = 0;
    for (let i = 0; i < this.length; i++) {
      this.data[i] = Math.tanh(this.data[i] * 1.2);
      max = Math.max(max, Math.abs(this.data[i]));
    }
    const gain = max > 0 ? peak / max : 1;
    const fade = Math.floor(0.012 * SR);
    for (let i = 0; i < this.length; i++) {
      let v = this.data[i] * gain;
      if (i < fade) v *= i / fade;
      if (i > this.length - fade) v *= (this.length - i) / fade;
      this.data[i] = v;
    }
    return this;
  }

  toWav() {
    const bytes = 2;
    const buffer = Buffer.alloc(44 + this.length * bytes);
    buffer.write("RIFF", 0);
    buffer.writeUInt32LE(36 + this.length * bytes, 4);
    buffer.write("WAVE", 8);
    buffer.write("fmt ", 12);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(SR, 24);
    buffer.writeUInt32LE(SR * bytes, 28);
    buffer.writeUInt16LE(bytes, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write("data", 36);
    buffer.writeUInt32LE(this.length * bytes, 40);
    for (let i = 0; i < this.length; i++) {
      const s = Math.max(-1, Math.min(1, this.data[i]));
      buffer.writeInt16LE(Math.round(s * 32767), 44 + i * bytes);
    }
    return buffer;
  }
}

/* ------------------------------ 鼓组 ------------------------------ */

function kick(tr, t0, gain = 0.9, f0 = 118, f1 = 46, dur = 0.42) {
  tr.render(t0, dur, (t) => {
    const f = f1 + (f0 - f1) * Math.exp(-t * 32);
    const phase = 2 * Math.PI * (f1 * t + ((f0 - f1) * (1 - Math.exp(-t * 32))) / 32);
    return Math.sin(phase) * Math.exp(-t * 8) * gain;
  });
}

function snare(tr, t0, gain = 0.55, dur = 0.22) {
  let last = 0;
  tr.render(t0, dur, (t) => {
    const n = tr.noise();
    const hp = n - last;
    last = n;
    return (hp * 0.6 + Math.sin(2 * Math.PI * 185 * t) * 0.35) * Math.exp(-t * 22) * gain;
  });
}

function hat(tr, t0, gain = 0.12, open = false) {
  let last = 0;
  const dur = open ? 0.28 : 0.06;
  tr.render(t0, dur, (t) => {
    const n = tr.noise();
    const hp = n - last;
    last = n;
    return hp * Math.exp(-t * (open ? 18 : 75)) * gain;
  });
}

/* ------------------------------ 音色 ------------------------------ */

function bass(tr, t0, note, dur, gain = 0.5, glideFrom = null) {
  const f0 = glideFrom ? midi(glideFrom) : midi(note);
  const f1 = midi(note);
  tr.render(t0, dur, (t) => {
    const glide = Math.min(1, t / 0.09);
    const f = f0 + (f1 - f0) * glide;
    const env = Math.min(1, t / 0.012) * Math.exp(-t * 0.85);
    return (Math.sin(2 * Math.PI * f * t) + 0.18 * Math.sin(4 * Math.PI * f * t)) * env * gain;
  });
}

function rhodes(tr, t0, notes, dur, gain = 0.16) {
  for (const note of notes) {
    const f = midi(note);
    const detune = 1 + (tr.rng() - 0.5) * 0.002;
    tr.render(t0, dur, (t) => {
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 1.6);
      const trem = 0.85 + 0.15 * Math.sin(2 * Math.PI * 5.2 * t + note);
      return (
        (Math.sin(2 * Math.PI * f * detune * t) * 0.7 +
          Math.sin(4 * Math.PI * f * t) * 0.22 +
          Math.sin(6 * Math.PI * f * t) * 0.08) *
        env *
        trem *
        gain
      );
    });
  }
}

function pad(tr, t0, notes, dur, gain = 0.12) {
  for (const note of notes) {
    const f = midi(note);
    tr.render(t0, dur, (t) => {
      const attack = Math.min(1, t / 0.9);
      const release = Math.min(1, Math.max(0, (dur - t) / 0.8));
      let value = 0;
      for (let h = 1; h <= 5; h++) value += Math.sin(2 * Math.PI * f * h * t + h) / h;
      const drift = 1 + 0.0015 * Math.sin(2 * Math.PI * 0.15 * t + note);
      return value * attack * release * gain * drift;
    });
  }
}

function pluck(tr, t0, note, gain = 0.18, dur = 1.4) {
  const f = midi(note);
  tr.render(t0, dur, (t) => {
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 3.4);
    return (
      (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 2.01 * t) + 0.15 * Math.sin(2 * Math.PI * f * 3 * t)) *
      env *
      gain
    );
  });
}

function vinyl(tr, seconds, amount = 0.035) {
  tr.render(0, seconds, (t) => {
    const hiss = tr.noise() * 0.05;
    const crackle = tr.rng() < 0.00022 ? tr.noise() * 0.7 : 0;
    return (hiss * 0.35 + crackle) * amount;
  });
}

/* ------------------------------ 编曲 ------------------------------ */

function lofi() {
  const bpm = 82;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = 4;
  const tr = new Track(bar * bars, 11);
  const chords = [
    [57, 60, 64, 67, 71], // Am9
    [53, 57, 60, 64], // Fmaj7
    [48, 55, 59, 64], // Cmaj7
    [55, 59, 62, 65], // G7
  ];
  const roots = [45, 41, 36, 43];

  for (let b = 0; b < bars; b++) {
    const t = b * bar;
    const chord = chords[b % 4];
    rhodes(tr, t, chord, bar * 0.95, 0.14);
    rhodes(tr, t + beat * 1.75, chord.slice(1, 4), beat * 1.4, 0.09);
    bass(tr, t, roots[b % 4], beat * 1.3, 0.55);
    bass(tr, t + beat * 2.5, roots[b % 4] + 12, beat * 0.9, 0.3);

    kick(tr, t, 0.85);
    kick(tr, t + beat * 2.5, 0.6);
    snare(tr, t + beat, 0.42);
    snare(tr, t + beat * 3, 0.46);

    for (let step = 0; step < 8; step++) {
      if (tr.rng() < 0.14) continue;
      hat(tr, t + step * (beat / 2), 0.055 + tr.rng() * 0.03);
    }
    hat(tr, t + beat * 3.5, 0.07, true);

    // 每小节一点旋律点缀
    if (b % 2 === 1) pluck(tr, t + beat * 2.75, chord[2] + 12, 0.07, 1.2);
  }

  vinyl(tr, bar * bars, 0.045);
  return tr.finish(0.86);
}

function hiphop() {
  const bpm = 74;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = 4;
  const tr = new Track(bar * bars, 23);
  const chords = [
    [50, 57, 60, 65], // Dm7
    [46, 53, 58, 62], // Bb
    [41, 48, 53, 57], // F
    [48, 55, 60, 64], // C
  ];
  const roots = [38, 34, 29, 36];

  for (let b = 0; b < bars; b++) {
    const t = b * bar;
    rhodes(tr, t, chords[b % 4], bar * 0.8, 0.12);
    bass(tr, t, roots[b % 4], beat * 1.6, 0.62, roots[b % 4] + 5);
    bass(tr, t + beat * 2.5, roots[b % 4], beat * 1.1, 0.5);

    kick(tr, t, 0.95);
    kick(tr, t + beat * 1.75, 0.55);
    kick(tr, t + beat * 2.5, 0.7);
    snare(tr, t + beat, 0.5);
    snare(tr, t + beat * 3, 0.52);

    for (let step = 0; step < 8; step++) {
      if (step % 2 === 1 && tr.rng() < 0.35) continue;
      hat(tr, t + step * (beat / 2), 0.06 + tr.rng() * 0.04);
    }
    hat(tr, t + beat * 3.75, 0.08, true);
  }

  return tr.finish(0.9);
}

function future() {
  const bpm = 96;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = 4;
  const tr = new Track(bar * bars, 41);
  const chords = [
    [48, 55, 60, 63], // Cm
    [44, 51, 56, 60], // Ab
    [39, 51, 55, 58], // Eb
    [46, 53, 58, 62], // Bb
  ];

  for (let b = 0; b < bars; b++) {
    const t = b * bar;
    const chord = chords[b % 4];
    pad(tr, t, chord, bar, 0.07);
    bass(tr, t, chord[0] - 12, beat * 2, 0.5);

    // 16 分音符琶音
    for (let step = 0; step < 16; step++) {
      const note = chord[[0, 1, 2, 3, 2, 1][step % 6]] + (step % 8 >= 4 ? 12 : 0);
      pluck(tr, t + step * (beat / 4), note, 0.07 + (step % 4 === 0 ? 0.03 : 0), 0.55);
    }

    for (let q = 0; q < 4; q++) kick(tr, t + q * beat, 0.8);
    snare(tr, t + beat, 0.38);
    snare(tr, t + beat * 3, 0.4);

    for (let step = 0; step < 16; step++) {
      hat(tr, t + step * (beat / 4), step % 4 === 2 ? 0.06 : 0.035);
    }
  }

  return tr.finish(0.88);
}

function ambient() {
  const bpm = 68;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const bars = 4;
  const tr = new Track(bar * bars, 67);
  const chords = [
    [45, 52, 57, 60, 64],
    [41, 48, 53, 57, 60],
    [48, 55, 60, 64, 67],
    [43, 50, 55, 59, 62],
  ];
  const melody = [72, 76, 79, 81, 79, 76, 72, 69];

  for (let b = 0; b < bars; b++) {
    const t = b * bar;
    pad(tr, t, chords[b % 4], bar * 1.05, 0.11);
    if (b % 2 === 0) pluck(tr, t + beat * 2, melody[(b / 2) % 4], 0.09, 3.2);
    if (b % 2 === 1) pluck(tr, t + beat * 1.5, melody[4 + (b % 4)], 0.06, 2.4);
  }

  // 低频铺底 + 空气声
  tr.render(0, bar * bars, (t) => Math.sin(2 * Math.PI * 55 * t) * 0.06 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.05 * t)));
  vinyl(tr, bar * bars, 0.02);
  return tr.finish(0.8);
}

/* ------------------------------ 输出 ------------------------------ */

fs.mkdirSync(outDir, { recursive: true });

const tracks = [
  ["lofi-loop.wav", lofi],
  ["hiphop-loop.wav", hiphop],
  ["future-loop.wav", future],
  ["ambient-loop.wav", ambient],
];

for (const [file, make] of tracks) {
  const tr = make();
  fs.writeFileSync(path.join(outDir, file), tr.toWav());
  const seconds = (tr.length / SR).toFixed(1);
  console.log(`✓ ${file}  ${seconds}s`);
}

console.log(`\n音频已生成到 ${outDir}`);

#!/usr/bin/env node
/**
 * 生成原创采样包（全部为程序合成，版权归本站所有）
 *
 * 运行：node scripts/generate-packs.mjs
 * 输出：imports/<slug>/ 下的 wav + cover.jpg + manifest.json
 * 之后运行 npm run import:samples 即可入库。
 */
import fs from "node:fs";
import path from "node:path";

const SR = 44100;
const root = path.join(process.cwd());
const importsDir = path.join(root, "imports");
const assetsDir = path.join(root, "public", "assets");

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

  noise() {
    return this.rng() * 2 - 1;
  }

  render(t0, duration, fn) {
    const n = Math.floor(duration * SR);
    const start = Math.round(t0 * SR);
    for (let i = 0; i < n; i++) {
      const idx = start + i;
      if (idx < 0 || idx >= this.length) continue;
      this.data[idx] += fn(i / SR, i);
    }
  }

  /** 裁掉尾部静音，避免每个文件都一样长 */
  trim(threshold = 0.0008) {
    let last = this.length - 1;
    while (last > 0 && Math.abs(this.data[last]) < threshold) last -= 1;
    this.length = Math.min(this.length, last + 1);
    this.data = this.data.subarray(0, this.length);
    return this;
  }

  finish(peak = 0.9) {
    let max = 0;
    for (let i = 0; i < this.length; i++) {
      this.data[i] = Math.tanh(this.data[i] * 1.15);
      max = Math.max(max, Math.abs(this.data[i]));
    }
    const gain = max > 0 ? peak / max : 1;
    const fade = Math.floor(0.01 * SR);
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

/* ------------------------------ 鼓与打击 ------------------------------ */

function kick(tr, t0 = 0, gain = 0.95, f0 = 122, f1 = 48, dur = 0.45) {
  tr.render(t0, dur, (t) => {
    const f = f1 + (f0 - f1) * Math.exp(-t * 30);
    const phase = 2 * Math.PI * (f1 * t + ((f0 - f1) * (1 - Math.exp(-t * 30))) / 30);
    return Math.sin(phase) * Math.exp(-t * 8) * gain;
  });
}

function snare(tr, t0, gain = 0.6, dur = 0.24, tone = 185) {
  let last = 0;
  tr.render(t0, dur, (t) => {
    const n = tr.noise();
    const hp = n - last;
    last = n;
    return (hp * 0.62 + Math.sin(2 * Math.PI * tone * t) * 0.32) * Math.exp(-t * 20) * gain;
  });
}

function hat(tr, t0, gain = 0.12, open = false) {
  let last = 0;
  const dur = open ? 0.3 : 0.07;
  tr.render(t0, dur, (t) => {
    const n = tr.noise();
    const hp = n - last;
    last = n;
    return hp * Math.exp(-t * (open ? 16 : 70)) * gain;
  });
}

function clap(tr, t0, gain = 0.45) {
  for (let burst = 0; burst < 4; burst++) {
    let last = 0;
    tr.render(t0 + burst * 0.011, 0.16, (t) => {
      const n = tr.noise();
      const hp = n - last;
      last = n;
      return hp * Math.exp(-t * 45) * gain * (burst === 3 ? 1 : 0.7);
    });
  }
}

function rim(tr, t0, gain = 0.35, freq = 1700) {
  tr.render(t0, 0.08, (t) => Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 65) * gain + tr.noise() * 0.05 * Math.exp(-t * 80));
}

function tom(tr, t0, gain = 0.55, f0 = 190, f1 = 92) {
  tr.render(t0, 0.5, (t) => {
    const f = f1 + (f0 - f1) * Math.exp(-t * 9);
    return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 5) * gain;
  });
}

function metallic(tr, t0, gain = 0.4, base = 320, ratio = 1.41) {
  tr.render(t0, 0.7, (t) => {
    const mod = Math.sin(2 * Math.PI * base * ratio * t) * 3.2;
    return Math.sin(2 * Math.PI * base * t + mod) * Math.exp(-t * 6) * gain;
  });
}

function zap(tr, t0, gain = 0.4) {
  tr.render(t0, 0.22, (t) => {
    const f = 1800 * Math.exp(-t * 22) + 120;
    return (Math.sin(2 * Math.PI * f * t) * 0.7 + tr.noise() * 0.25) * Math.exp(-t * 14) * gain;
  });
}

function tick(tr, t0, gain = 0.3) {
  tr.render(t0, 0.03, (t) => tr.noise() * Math.exp(-t * 180) * gain);
}

function cowbell(tr, t0, gain = 0.28) {
  tr.render(t0, 0.35, (t) => {
    const a = Math.sin(2 * Math.PI * 540 * t);
    const b = Math.sin(2 * Math.PI * 800 * t);
    return (a + b) * 0.5 * Math.exp(-t * 9) * gain;
  });
}

/* ------------------------------ 音色与和声 ------------------------------ */

function sub(tr, t0, note, dur, gain = 0.6) {
  const f = midi(note);
  tr.render(t0, dur, (t) => Math.sin(2 * Math.PI * f * t) * Math.min(1, t / 0.02) * Math.exp(-t * 0.25) * gain);
}

function reese(tr, t0, note, dur, gain = 0.28) {
  const f = midi(note);
  let lp = 0;
  tr.render(t0, dur, (t) => {
    const saw = (p) => 2 * ((f * p * t) % 1) - 1;
    const raw = saw(1.004) * 0.5 + saw(0.996) * 0.5;
    lp += (raw - lp) * 0.08;
    const env = Math.min(1, t / 0.05) * Math.min(1, Math.max(0, (dur - t) / 0.15));
    return lp * env * gain;
  });
}

function pluck(tr, t0, note, gain = 0.2, dur = 1.2) {
  const f = midi(note);
  tr.render(t0, dur, (t) => {
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 3.6);
    return (
      (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 2.01 * t) + 0.15 * Math.sin(2 * Math.PI * f * 3 * t)) *
      env *
      gain
    );
  });
}

function acid(tr, t0, note, dur, gain = 0.22) {
  const f = midi(note);
  let lp = 0;
  tr.render(t0, dur, (t) => {
    const saw = 2 * ((f * t) % 1) - 1;
    const cutoff = 0.04 + 0.5 * Math.exp(-t * 6);
    lp += (saw - lp) * cutoff;
    return lp * Math.min(1, t / 0.01) * Math.exp(-t * 1.4) * gain;
  });
}

function pad(tr, t0, notes, dur, gain = 0.12) {
  for (const note of notes) {
    const f = midi(note);
    tr.render(t0, dur, (t) => {
      const attack = Math.min(1, t / 1.1);
      const release = Math.min(1, Math.max(0, (dur - t) / 1.2));
      let value = 0;
      for (let h = 1; h <= 5; h++) value += Math.sin(2 * Math.PI * f * h * t + h) / h;
      return value * attack * release * gain;
    });
  }
}

function bell(tr, t0, note, gain = 0.2, dur = 2.4) {
  const f = midi(note);
  tr.render(t0, dur, (t) => {
    const mod = Math.sin(2 * Math.PI * f * 2.01 * t) * 1.6;
    return Math.sin(2 * Math.PI * f * t + mod) * Math.exp(-t * 1.8) * gain;
  });
}

function stab(tr, t0, notes, gain = 0.16, dur = 0.7) {
  for (const note of notes) {
    const f = midi(note);
    tr.render(t0, dur, (t) => {
      let value = 0;
      for (let h = 1; h <= 4; h++) value += Math.sin(2 * Math.PI * f * h * t) / h;
      return value * Math.min(1, t / 0.005) * Math.exp(-t * 5.5) * gain;
    });
  }
}

/* ------------------------------ 氛围与转场 ------------------------------ */

function drone(tr, dur, notes, gain = 0.1) {
  notes.forEach((note, index) => {
    const f = midi(note);
    tr.render(0, dur, (t) => {
      const drift = 1 + 0.0012 * Math.sin(2 * Math.PI * (0.07 + index * 0.03) * t);
      return Math.sin(2 * Math.PI * f * drift * t) * gain;
    });
  });
}

function texture(tr, dur, gain = 0.18, cutoff = 0.06) {
  let lp = 0;
  tr.render(0, dur, (t) => {
    const n = tr.noise();
    lp += (n - lp) * cutoff;
    const swell = 0.55 + 0.45 * Math.sin(2 * Math.PI * 0.18 * t);
    return lp * swell * gain;
  });
}

function riser(tr, dur, gain = 0.3) {
  let lp = 0;
  tr.render(0, dur, (t) => {
    const p = t / dur;
    const n = tr.noise();
    lp += (n - lp) * (0.02 + p * 0.25);
    const tone = Math.sin(2 * Math.PI * (160 + p * p * 1400) * t) * 0.25;
    return (lp + tone) * Math.pow(p, 1.3) * gain;
  });
}

function downlifter(tr, dur, gain = 0.3) {
  let lp = 0;
  tr.render(0, dur, (t) => {
    const p = 1 - t / dur;
    const n = tr.noise();
    lp += (n - lp) * (0.02 + p * 0.3);
    const tone = Math.sin(2 * Math.PI * (70 + p * p * 900) * t) * 0.3;
    return (lp + tone) * Math.pow(p, 1.1) * gain;
  });
}

function impact(tr, t0 = 0, gain = 0.8) {
  tr.render(t0, 1.6, (t) => {
    const f = 46 + 90 * Math.exp(-t * 12);
    return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 3.2) * gain + tr.noise() * Math.exp(-t * 28) * 0.25;
  });
}

function sweep(tr, dur, gain = 0.25) {
  let lp = 0;
  tr.render(0, dur, (t) => {
    const p = t / dur;
    const n = tr.noise();
    lp += (n - lp) * (0.01 + 0.2 * Math.sin(Math.PI * p));
    return lp * gain;
  });
}

/* ------------------------------ 包定义 ------------------------------ */

const COVERS = {
  "midnight-drums": "pack-hiphop.jpg",
  "lofi-drums": "cover-lofi.jpg",
  "synth-bass": "cover-electronic.jpg",
  "melody-pads": "art-02.jpg",
  "city-atmosphere": "art-04.jpg",
  "tech-percussion": "art-06.jpg",
  "retro-drum-machine": "pack-electronic.jpg",
  "dark-textures": "art-05.jpg",
  "loop-melodies": "art-01.jpg",
  transitions: "art-03.jpg",
};

const packs = [
  {
    slug: "midnight-drums",
    pack: "午夜鼓组",
    genre: "鼓组",
    bpm: 120,
    free: true,
    samples: [
      ["kick-01.wav", "低频鼓 01", "单次", (tr) => kick(tr, 0, 0.95)],
      ["kick-02.wav", "低频鼓 02", "单次", (tr) => kick(tr, 0, 0.9, 135, 52, 0.36)],
      ["snare-01.wav", "军鼓 01", "单次", (tr) => snare(tr, 0, 0.65)],
      ["clap-01.wav", "拍手 01", "单次", (tr) => clap(tr, 0.02, 0.5)],
      ["hat-closed.wav", "闭镲", "单次", (tr) => hat(tr, 0, 0.16)],
      ["hat-open.wav", "开镲", "单次", (tr) => hat(tr, 0, 0.15, true)],
    ],
  },
  {
    slug: "lofi-drums",
    pack: "低保真鼓组",
    genre: "鼓组",
    bpm: 85,
    free: false,
    samples: [
      ["kick-soft.wav", "柔软底鼓", "单次", (tr) => kick(tr, 0, 0.75, 105, 44, 0.5)],
      ["snare-dusty.wav", "尘埃军鼓", "单次", (tr) => snare(tr, 0, 0.5, 0.28, 170)],
      ["hat-soft.wav", "轻镲", "单次", (tr) => hat(tr, 0, 0.09)],
      ["rim.wav", "鼓边", "单次", (tr) => rim(tr, 0, 0.3, 1500)],
      ["tom-low.wav", "低通鼓", "单次", (tr) => tom(tr, 0, 0.5, 160, 78)],
      ["perc.wav", "木块打击", "单次", (tr) => metallic(tr, 0, 0.28, 420, 1.27)],
    ],
  },
  {
    slug: "synth-bass",
    pack: "合成贝斯",
    genre: "贝斯",
    bpm: 110,
    free: false,
    samples: [
      ["sub-01.wav", "超低音 01", "单次", (tr) => sub(tr, 0, 33, 1.8, 0.7)],
      ["sub-02.wav", "超低音 02", "单次", (tr) => sub(tr, 0, 28, 2, 0.7)],
      ["reese-01.wav", "撕裂贝斯", "单次", (tr) => reese(tr, 0, 33, 2, 0.3)],
      ["pluck-bass.wav", "拨弦贝斯", "单次", (tr) => pluck(tr, 0, 40, 0.3, 1)],
      ["acid-01.wav", "酸性贝斯", "单次", (tr) => acid(tr, 0, 36, 1.2, 0.26)],
      ["808-slide.wav", "808 滑音", "单次", (tr) => {
        tr.render(0, 2.2, (t) => {
          const f = midi(29) * (1 + 0.35 * Math.exp(-t * 2.2));
          return Math.sin(2 * Math.PI * f * t) * Math.min(1, t / 0.01) * Math.exp(-t * 0.7) * 0.7;
        });
      }],
    ],
  },
  {
    slug: "melody-pads",
    pack: "旋律铺底",
    genre: "旋律",
    bpm: 90,
    free: false,
    samples: [
      ["pad-cmin.wav", "C 小调铺底", "循环", (tr) => pad(tr, 0, [48, 55, 60, 63], 4, 0.11)],
      ["pad-fmaj.wav", "F 大调铺底", "循环", (tr) => pad(tr, 0, [41, 48, 53, 57], 4, 0.11)],
      ["stab-01.wav", "和弦短音", "单次", (tr) => stab(tr, 0, [60, 63, 67, 70], 0.18)],
      ["bell-01.wav", "钟声", "单次", (tr) => bell(tr, 0, 72, 0.22)],
      ["pluck-01.wav", "拨弦旋律", "单次", (tr) => pluck(tr, 0, 67, 0.22, 1.6)],
      ["arp-01.wav", "琶音", "循环", (tr) => {
        const notes = [60, 63, 67, 70, 67, 63];
        notes.forEach((note, i) => pluck(tr, i * 0.16, note + (i % 4 >= 2 ? 12 : 0), 0.14, 0.7));
      }],
    ],
  },
  {
    slug: "city-atmosphere",
    pack: "城市氛围",
    genre: "氛围",
    bpm: 0,
    free: true,
    samples: [
      ["drone-01.wav", "城市低频", "循环", (tr) => drone(tr, 5, [36, 43, 48], 0.1)],
      ["texture-rain.wav", "雨声纹理", "循环", (tr) => texture(tr, 5, 0.2, 0.09)],
      ["hum-01.wav", "机房嗡鸣", "循环", (tr) => drone(tr, 4, [41, 41.4, 48], 0.09)],
      ["wind-01.wav", "风洞", "循环", (tr) => texture(tr, 4, 0.16, 0.03)],
      ["riser-city.wav", "城市上升音", "单次", (tr) => riser(tr, 2.4, 0.32)],
      ["impact-city.wav", "低频撞击", "单次", (tr) => impact(tr, 0, 0.75)],
    ],
  },
  {
    slug: "tech-percussion",
    pack: "科技打击",
    genre: "鼓组",
    bpm: 128,
    free: false,
    samples: [
      ["glitch-tick.wav", "故障咔哒", "单次", (tr) => tick(tr, 0, 0.35)],
      ["metallic-hit.wav", "金属敲击", "单次", (tr) => metallic(tr, 0, 0.42, 280, 1.63)],
      ["zap.wav", "电流", "单次", (tr) => zap(tr, 0, 0.42)],
      ["click.wav", "数字点击", "单次", (tr) => tick(tr, 0, 0.3)],
      ["industrial-hit.wav", "工业撞击", "单次", (tr) => metallic(tr, 0, 0.5, 160, 2.71)],
      ["perc-loop.wav", "科技打击循环", "循环", (tr) => {
        for (let i = 0; i < 8; i++) tick(tr, i * 0.234, 0.12 + (i % 2) * 0.05);
        metallic(tr, 0.234, 0.2, 300, 1.41);
        metallic(tr, 1.17, 0.22, 240, 1.73);
      }],
    ],
  },
  {
    slug: "retro-drum-machine",
    pack: "复古鼓机",
    genre: "鼓组",
    bpm: 120,
    free: false,
    samples: [
      ["808-kick.wav", "808 底鼓", "单次", (tr) => kick(tr, 0, 0.95, 88, 43, 0.7)],
      ["909-hat.wav", "909 闭镲", "单次", (tr) => hat(tr, 0, 0.14)],
      ["909-rim.wav", "909 鼓边", "单次", (tr) => rim(tr, 0, 0.32, 1620)],
      ["tom-909.wav", "909 通鼓", "单次", (tr) => tom(tr, 0, 0.5, 210, 110)],
      ["cowbell.wav", "牛铃", "单次", (tr) => cowbell(tr, 0, 0.26)],
      ["909-snare.wav", "909 军鼓", "单次", (tr) => snare(tr, 0, 0.6, 0.26, 210)],
    ],
  },
  {
    slug: "dark-textures",
    pack: "暗色纹理",
    genre: "氛围",
    bpm: 0,
    free: false,
    samples: [
      ["dark-drone.wav", "暗色持续音", "循环", (tr) => drone(tr, 5, [31, 38, 43], 0.11)],
      ["noise-texture.wav", "噪声音画", "循环", (tr) => texture(tr, 4, 0.18, 0.05)],
      ["sub-drone.wav", "低频暗流", "循环", (tr) => drone(tr, 4, [26, 33], 0.13)],
      ["metallic-drone.wav", "金属共鸣", "循环", (tr) => metallic(tr, 0.02, 0.16, 96, 3.11)],
      ["pulse.wav", "脉冲纹理", "循环", (tr) => {
        for (let i = 0; i < 10; i++) tick(tr, i * 0.4, 0.08);
        texture(tr, 4, 0.1, 0.04);
      }],
      ["sweep-dark.wav", "暗色扫频", "单次", (tr) => sweep(tr, 3, 0.3)],
    ],
  },
  {
    slug: "loop-melodies",
    pack: "环形旋律",
    genre: "旋律",
    bpm: 120,
    free: false,
    samples: [
      ["arp-loop.wav", "琶音循环", "循环", (tr) => {
        const notes = [57, 60, 64, 67, 64, 60];
        for (let i = 0; i < 24; i++) pluck(tr, i * 0.125, notes[i % 6] + (i % 8 >= 4 ? 12 : 0), 0.12, 0.5);
      }],
      ["pluck-loop.wav", "拨弦循环", "循环", (tr) => {
        const melody = [64, 67, 71, 69, 67, 64, 62, 60];
        melody.forEach((note, i) => pluck(tr, i * 0.5, note, 0.16, 0.9));
      }],
      ["pad-loop.wav", "铺底循环", "循环", (tr) => {
        pad(tr, 0, [48, 55, 60, 63], 2, 0.1);
        pad(tr, 2, [46, 53, 58, 62], 2, 0.1);
      }],
      ["bass-loop.wav", "贝斯循环", "循环", (tr) => {
        [36, 36, 43, 41].forEach((note, i) => sub(tr, i * 1, note, 0.9, 0.5));
      }],
      ["bell-loop.wav", "钟声循环", "循环", (tr) => {
        [72, 76, 79, 84].forEach((note, i) => bell(tr, i * 1, note, 0.14, 1.8));
      }],
      ["stab-loop.wav", "和弦循环", "循环", (tr) => {
        [0, 1, 2, 3].forEach((i) => stab(tr, i * 1, [60, 63, 67], 0.12, 0.9));
      }],
    ],
  },
  {
    slug: "transitions",
    pack: "转场音效",
    genre: "氛围",
    bpm: 0,
    free: false,
    samples: [
      ["riser-8.wav", "八拍上升", "单次", (tr) => riser(tr, 4, 0.34)],
      ["riser-4.wav", "四拍上升", "单次", (tr) => riser(tr, 2, 0.32)],
      ["downlifter.wav", "下降音", "单次", (tr) => downlifter(tr, 3, 0.3)],
      ["impact.wav", "撞击", "单次", (tr) => impact(tr, 0, 0.8)],
      ["sweep.wav", "扫频", "单次", (tr) => sweep(tr, 3, 0.28)],
      ["sub-drop.wav", "低音下坠", "单次", (tr) => {
        tr.render(0, 2.4, (t) => {
          const f = 110 * Math.exp(-t * 1.4) + 28;
          return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 1.1) * 0.75;
        });
      }],
    ],
  },
];

/* ------------------------------ 输出 ------------------------------ */

fs.mkdirSync(importsDir, { recursive: true });
let total = 0;

for (const pack of packs) {
  const dir = path.join(importsDir, pack.slug);
  fs.mkdirSync(dir, { recursive: true });

  const coverName = COVERS[pack.slug];
  if (coverName) {
    fs.copyFileSync(path.join(assetsDir, coverName), path.join(dir, "cover.jpg"));
  }

  const manifestSamples = [];
  for (const [file, title, type, render] of pack.samples) {
    const track = new Track(6, hashSeed(`${pack.slug}-${file}`));
    render(track);
    track.trim();
    track.finish(0.9);
    fs.writeFileSync(path.join(dir, file), track.toWav());
    // 按实际渲染长度裁剪静音
    manifestSamples.push({ file, title, type });
    total += 1;
  }

  const manifest = {
    pack: pack.pack,
    slug: pack.slug,
    genre: pack.genre,
    bpm: pack.bpm,
    key: "无调性",
    free: pack.free,
    ...(coverName ? { cover: "cover.jpg" } : {}),
    samples: manifestSamples,
  };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(`✓ ${pack.slug.padEnd(22)} ${pack.pack}  ${pack.samples.length} 段${pack.free ? "（免费）" : ""}`);
}

console.log(`\n共生成 ${packs.length} 个包、${total} 段采样到 imports/`);
console.log("下一步：npm run import:samples");

function hashSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

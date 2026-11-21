"""生成 SoundWave 演示封面（抽象黑胶 / 声波视觉），无需外部素材。
运行：python scripts/generate-covers.py
"""
from __future__ import annotations

import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1024, 768
OUT = Path(__file__).resolve().parent.parent / "public" / "assets"


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def gradient_base(top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    rows = np.linspace(0, 1, H)[:, None, None]
    top_arr = np.array(top, dtype=np.float32)[None, None, :]
    bottom_arr = np.array(bottom, dtype=np.float32)[None, None, :]
    data = top_arr * (1 - rows) + bottom_arr * rows
    return Image.fromarray(np.uint8(np.repeat(data, W, axis=1)), "RGB")


def add_glow(base: Image.Image, color: tuple[int, int, int], center: tuple[int, int], radius: int, strength: float) -> Image.Image:
    base = base.convert("RGB")
    layer = Image.new("RGB", (W, H), (0, 0, 0))
    draw = ImageDraw.Draw(layer)
    x, y = center
    draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=color)
    layer = layer.filter(ImageFilter.GaussianBlur(radius * 0.55))
    arr = np.asarray(base, dtype=np.float32) + np.asarray(layer, dtype=np.float32) * strength
    return Image.fromarray(np.uint8(np.clip(arr, 0, 255)), "RGB")


def draw_vinyl(base: Image.Image, color: tuple[int, int, int], center: tuple[int, int], radius: int) -> Image.Image:
    base = base.convert("RGBA")
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    x, y = center

    # 唱片阴影
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse([x - radius - 20, y - radius + 10, x + radius + 20, y + radius + 50], fill=(0, 0, 0, 180))
    shadow = shadow.filter(ImageFilter.GaussianBlur(30))
    layer.alpha_composite(shadow)

    draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=(8, 8, 10, 255))
    for index in range(14):
        r = radius - 14 - index * (radius // 20)
        shade = 24 + index * 2
        draw.ellipse([x - r, y - r, x + r, y + r], outline=(shade, shade, shade + 4, 150), width=1)

    # 高光弧线
    draw.arc([x - radius + 8, y - radius + 8, x + radius - 8, y + radius - 8], 200, 250, fill=(255, 255, 255, 32), width=10)
    draw.arc([x - radius + 8, y - radius + 8, x + radius - 8, y + radius - 8], 35, 60, fill=(255, 255, 255, 18), width=6)

    label_r = radius // 3.2
    draw.ellipse([x - label_r, y - label_r, x + label_r, y + label_r], fill=color + (255,))
    draw.ellipse([x - label_r + 6, y - label_r + 6, x + label_r - 6, y + label_r - 6], outline=(0, 0, 0, 70), width=2)
    draw.ellipse([x - 9, y - 9, x + 9, y + 9], fill=(10, 10, 12, 255))

    layer = layer.filter(ImageFilter.GaussianBlur(0.4))
    base.alpha_composite(layer)
    return base


def draw_bars(base: Image.Image, color: tuple[int, int, int], rng: random.Random) -> Image.Image:
    base = base.convert("RGBA")
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    sharp = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sharp)

    count = 46
    step = (W - 160) / count
    for index in range(count):
        wave = (math.sin(index * 0.42) + 1) / 2
        wave2 = (math.sin(index * 0.13 + 1.4) + 1) / 2
        height = 26 + (wave * 0.62 + wave2 * 0.38) * 260 * (0.55 + rng.random() * 0.45)
        x = 80 + index * step
        y = H * 0.56
        box = [x, y - height / 2, x + step * 0.46, y + height / 2]
        gd.rounded_rectangle(box, radius=6, fill=color + (255,))
        sd.rounded_rectangle(box, radius=6, fill=color + (255,))

    glow = glow.filter(ImageFilter.GaussianBlur(16))
    base.alpha_composite(Image.blend(Image.new("RGBA", (W, H), (0, 0, 0, 0)), glow, 0.85))
    base.alpha_composite(sharp)
    return base


def add_grain(base: Image.Image, rng: random.Random, amount: int = 7) -> Image.Image:
    arr = np.asarray(base, dtype=np.int16)
    noise = np.random.default_rng(rng.randint(0, 10**6)).integers(-amount, amount + 1, (H, W, 1))
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def vignette(base: Image.Image) -> Image.Image:
    yy, xx = np.mgrid[0:H, 0:W]
    cx, cy = W / 2, H / 2
    dist = np.sqrt(((xx - cx) / (W * 0.62)) ** 2 + ((yy - cy) / (H * 0.62)) ** 2)
    mask = np.clip(1.1 - dist**2, 0, 1)[..., None]
    arr = np.asarray(base, dtype=np.float32) * (0.55 + 0.45 * mask)
    return Image.fromarray(np.uint8(np.clip(arr, 0, 255)), "RGB")


def make_cover(seed: int, accent: str, second: str, motif: str) -> Image.Image:
    rng = random.Random(seed)
    accent_rgb = hex_rgb(accent)
    second_rgb = hex_rgb(second)

    base = gradient_base((10, 10, 16), tuple(int(c * 0.22) for c in second_rgb)).convert("RGBA")
    base = add_glow(base, tuple(int(c * 0.55) for c in accent_rgb), (rng.randint(150, 870), rng.randint(120, 520)), 330, 0.6)

    if motif == "vinyl":
        base = draw_vinyl(base, accent_rgb, (int(W * 0.66), int(H * 0.52)), 280)
        base = add_glow(base, tuple(int(c * 0.25) for c in accent_rgb), (int(W * 0.32), int(H * 0.7)), 240, 0.5)
    elif motif == "ring":
        draw = ImageDraw.Draw(base)
        cx, cy = int(W * 0.52), int(H * 0.5)
        for index in range(9):
            r = 90 + index * 58
            draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=accent_rgb + (int(190 - index * 16),), width=2)
        draw.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], fill=accent_rgb + (255,))
        base = add_glow(base, tuple(int(c * 0.35) for c in accent_rgb), (cx, cy), 220, 0.45)
    else:
        base = draw_bars(base, accent_rgb, rng)

    base = vignette(base.convert("RGB"))
    base = add_grain(base, rng)
    return base


COVERS = [
    ("art-01.jpg", 11, "#ff5500", "#ff8a3d", "vinyl"),
    ("art-02.jpg", 23, "#8b5cf6", "#22d3ee", "bars"),
    ("art-03.jpg", 37, "#22d3ee", "#3b82f6", "ring"),
    ("art-04.jpg", 41, "#ff2d78", "#ff5500", "bars"),
    ("art-05.jpg", 59, "#a3e635", "#14b8a6", "vinyl"),
    ("art-06.jpg", 67, "#f59e0b", "#ef4444", "ring"),
]

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for filename, seed, accent, second, motif in COVERS:
        image = make_cover(seed, accent, second, motif)
        image.save(OUT / filename, quality=90)
        print(f"done {filename} ({motif})")

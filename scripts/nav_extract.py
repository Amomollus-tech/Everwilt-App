#!/usr/bin/env python3
"""
nav_extract.py — Prototype extraction of colour + alpha layers from manuscript masters.

Uses only Pillow and numpy.
Never modifies the source masters.

Removes baked light paper background and edge vignette approximately,
keeps light highlights (milky nectar) as real light pixels in the colour layer.

Renders each extracted master composited onto the C page tile at:
- full size (1536x1536)
- 48 dp @ 3x = 144 px
- 64 dp @ 3x = 192 px
- 96 dp @ 3x = 288 px

Outputs under docs/nav-extract/.
"""

import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

# Paths relative to repo root when run from root
MASTERS_DIR = Path("assets/everwilt/navigation/masters")
PAPER_PATH = Path("assets/everwilt/interior/paper@3x.png")
OUT_DIR = Path("docs/nav-extract")

MASTERS = [
    "home-bound-heart.webp",
    "calendar-rings-of-time.webp",
    "library-hidden-network.webp",
    "settings-hidden-blossom.webp",
]

SCALES = {
    "full": 1536,
    "48dp": 144,   # 48 * 3
    "64dp": 192,   # 64 * 3
    "96dp": 288,   # 96 * 3
}


def estimate_paper_color(arr: np.ndarray) -> np.ndarray:
    """Rough paper colour from bright, low-saturation regions (vignette-aware)."""
    lum = arr.mean(axis=2)
    # Prefer brighter pixels that are not extreme highlights
    mask = (lum > 180) & (lum < 245)
    if mask.sum() < 1000:
        mask = lum > 160
    return arr[mask].mean(axis=0)


def extract_layers(master_path: Path):
    im = Image.open(master_path).convert("RGB")
    arr = np.array(im).astype(np.float32)
    h, w = arr.shape[:2]

    paper = estimate_paper_color(arr)
    # Difference from estimated paper (vignette still present, so local-ish)
    diff = np.abs(arr - paper).mean(axis=2)
    # Soft alpha: ink and dark details become opaque, paper transparent
    alpha = np.clip((diff - 12) / 40.0, 0, 1)
    # Boost alpha a bit for mid-tones
    alpha = np.clip(alpha * 1.4, 0, 1)

    # Colour layer: original, but light highlights kept light
    # Where very bright and low diff (nectar glints), force toward white
    lum = arr.mean(axis=2)
    highlight = (lum > 220) & (diff < 25)
    colour = arr.copy()
    colour[highlight] = np.array([255, 248, 240])  # milky light

    # Mild edge fade to reduce remaining vignette in alpha
    yy, xx = np.mgrid[0:h, 0:w]
    edge = np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy))
    edge_fade = np.clip(edge / 40.0, 0, 1)
    alpha *= edge_fade

    alpha_u8 = (alpha * 255).astype(np.uint8)
    colour_u8 = np.clip(colour, 0, 255).astype(np.uint8)

    colour_im = Image.fromarray(colour_u8, "RGB")
    alpha_im = Image.fromarray(alpha_u8, "L")
    return colour_im, alpha_im


def composite_on_paper(colour: Image.Image, alpha: Image.Image, paper: Image.Image, size: int) -> Image.Image:
    """Resize extracted layers and composite over paper tile."""
    c = colour.resize((size, size), Image.Resampling.LANCZOS)
    a = alpha.resize((size, size), Image.Resampling.LANCZOS)
    p = paper.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")

    rgba = c.convert("RGBA")
    rgba.putalpha(a)
    # Composite extracted over paper
    out = Image.alpha_composite(p, rgba)
    return out.convert("RGB")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    paper = Image.open(PAPER_PATH).convert("RGB")

    for name in MASTERS:
        src = MASTERS_DIR / name
        if not src.exists():
            print(f"SKIP missing {src}")
            continue
        stem = src.stem
        print(f"Processing {name} ...")
        colour, alpha = extract_layers(src)

        for label, px in SCALES.items():
            rendered = composite_on_paper(colour, alpha, paper, px)
            out_path = OUT_DIR / f"{stem}-{label}.png"
            rendered.save(out_path, "PNG", optimize=True)
            print(f"  wrote {out_path} ({px}px)")

    print("Done.")


if __name__ == "__main__":
    main()

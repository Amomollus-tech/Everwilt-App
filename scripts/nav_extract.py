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

Outputs under docs/nav-extract/ (full-size PNGs are git-ignored; see full-size-review.jpg).

Prototype by Grok (G35). Lead review fixes: a local paper estimate (so the baked vignette and
foxing stains become transparent), highlights lighter than the paper kept fully opaque, and the
C page laid out at its real scale (stretched across a 412 dp page, repeated down it) instead of
the tile squeezed into a square.

G38 (Grok): optional per-master crop boxes [x, y, w, h] in master pixels. The crop is applied
to the master before extraction, and the 40 px edge fade to the crop. Lead review fixes: crops
are opt-in (--crops FILE; a plain run stays uncropped, so the committed review renders don't
change), every box is validated (whole numbers, square, inside the 1536 px master, known
master names) and a bad file is an error rather than a warning, and cropped renders are written
as <stem>-crop-<size>.png so they never overwrite the uncropped ones.
docs/nav-extract/placeholder-crops.json holds placeholder boxes only, until C23 supplies real ones.

Run from the repo root: python3 scripts/nav_extract.py [--crops docs/nav-extract/placeholder-crops.json]
"""

import argparse
import json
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


def load_crops(path: Path) -> dict:
    """
    Load crop boxes [x, y, w, h] keyed by master filename. Raises ValueError on anything wrong,
    so a mistyped box can never quietly produce a different review image.
    """
    data = json.loads(path.read_text())
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected an object keyed by master filename")
    crops = {}
    for name, box in data.items():
        if name not in MASTERS:
            raise ValueError(f"{path}: unknown master {name!r}")
        if not (isinstance(box, list) and len(box) == 4
                and all(isinstance(v, int) and not isinstance(v, bool) for v in box)):
            raise ValueError(f"{path}: {name}: box must be four whole numbers [x, y, w, h]")
        x, y, w, h = box
        if w != h:
            raise ValueError(f"{path}: {name}: box must be square (w {w} != h {h}); renders are square")
        if x < 0 or y < 0 or w < 1:
            raise ValueError(f"{path}: {name}: box must start inside the master and be non-empty")
        crops[name] = (x, y, w, h)
    return crops


def estimate_paper_color(arr: np.ndarray) -> np.ndarray:
    """Rough paper colour from bright, low-saturation regions (vignette-aware)."""
    lum = arr.mean(axis=2)
    # Prefer brighter pixels that are not extreme highlights
    mask = (lum > 180) & (lum < 245)
    if mask.sum() < 1000:
        mask = lum > 160
    return arr[mask].mean(axis=0)


def _box_blur(a: np.ndarray, r: int) -> np.ndarray:
    """Separable box blur with edge padding (numpy only); a is H x W or H x W x C."""
    for axis in (0, 1):
        pad = [(0, 0)] * a.ndim
        pad[axis] = (r + 1, r)
        c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
        hi = np.take(c, np.arange(2 * r + 1, c.shape[axis]), axis=axis)
        lo = np.take(c, np.arange(0, c.shape[axis] - 2 * r - 1), axis=axis)
        a = (hi - lo) / (2 * r + 1)
    return a


def local_paper(arr: np.ndarray, global_paper: np.ndarray, work: int = 192, radius: int = 6) -> np.ndarray:
    """
    Lead review fix: a per-pixel paper estimate instead of one global colour, so the baked
    vignette, burnt edges and foxing stains count as paper (transparent), not as ink.
    Pixels near the global paper tone are averaged (normalized convolution on a 192 px copy)
    and the estimate is spread into the drawn areas, then scaled back up.
    """
    h, w = arr.shape[:2]
    small = np.asarray(Image.fromarray(arr.astype(np.uint8)).resize((work, work), Image.Resampling.BOX)).astype(np.float32)
    d = np.abs(small - global_paper).mean(axis=2)
    lum = small.mean(axis=2)
    # Paper candidates: close to the global tone, or darker warm paper (vignette, stains)
    # with a hue like the paper's (red highest, blue lowest).
    warm = (small[..., 0] >= small[..., 1]) & (small[..., 1] >= small[..., 2])
    m = ((d < 28) | (warm & (lum > 150) & (d < 60))).astype(np.float32)
    num = small * m[..., None]
    est = None
    for r in (radius, radius * 3, radius * 9):  # widen until every pixel has paper nearby
        bn = _box_blur(_box_blur(num, r), r)
        bm = _box_blur(_box_blur(m, r), r)
        e = np.where(bm[..., None] > 1e-3, bn / np.maximum(bm[..., None], 1e-3), np.nan)
        est = e if est is None else np.where(np.isnan(est), e, est)
    est = np.where(np.isnan(est), global_paper, est)
    big = Image.fromarray(np.clip(est, 0, 255).astype(np.uint8)).resize((w, h), Image.Resampling.BICUBIC)
    return np.asarray(big).astype(np.float32)


def extract_layers(master_path: Path, crop_box: tuple[int, int, int, int] | None = None):
    im = Image.open(master_path).convert("RGB")
    if crop_box is not None:
        x, y, cw, ch = crop_box
        if x + cw > im.width or y + ch > im.height:
            raise ValueError(f"{master_path.name}: box {crop_box} runs outside the {im.width}x{im.height} master")
        im = im.crop((x, y, x + cw, y + ch))
        print(f"  cropped to {cw}x{ch} at ({x},{y})")
    arr = np.array(im).astype(np.float32)
    h, w = arr.shape[:2]

    global_paper = estimate_paper_color(arr)
    paper = local_paper(arr, global_paper)
    # Difference from the local paper estimate
    diff = np.abs(arr - paper).mean(axis=2)
    # Soft alpha: ink and dark details become opaque, paper transparent
    alpha = np.clip((diff - 12) / 40.0, 0, 1)
    # Boost alpha a bit for mid-tones
    alpha = np.clip(alpha * 1.4, 0, 1)

    # Lead review fix: highlights are pixels clearly lighter than the local paper (milky nectar,
    # glints). They keep their own colour and become fully opaque, so they stay light on the dark
    # C page. (The prototype forced near-paper bright pixels to white but left their alpha low.)
    # A highlight must be lighter than the paper overall too, so paper texture next to ink
    # (where the local estimate dips) never turns into opaque pale specks.
    lum = arr.mean(axis=2)
    plum = np.maximum(paper.mean(axis=2), float(global_paper.mean()))
    lift = np.clip((lum - plum - 15) / 20.0, 0, 1)
    alpha = np.maximum(alpha, lift)
    colour = arr

    # Mild edge fade to reduce remaining vignette in alpha (applied to the crop)
    yy, xx = np.mgrid[0:h, 0:w]
    edge = np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy))
    edge_fade = np.clip(edge / 40.0, 0, 1)
    alpha *= edge_fade

    alpha_u8 = (alpha * 255).astype(np.uint8)
    colour_u8 = np.clip(colour, 0, 255).astype(np.uint8)

    colour_im = Image.fromarray(colour_u8, "RGB")
    alpha_im = Image.fromarray(alpha_u8, "L")
    return colour_im, alpha_im


def paper_patch(paper: Image.Image, size: int, page_px: int = 1236) -> Image.Image:
    """
    Lead review fix: lay the C page out as the app does (D-ART-7: the tile is stretched across
    the page width only and repeats down it every 192 dp) on a 412 dp page at 3x, then take a
    size x size patch from it, so the texture keeps the page's scale instead of being squeezed.
    """
    tw, th = paper.size
    width = max(page_px, size)
    row = paper.resize((width, th), Image.Resampling.LANCZOS)
    col = Image.new("RGB", (width, size))
    for y in range(0, size, th):
        col.paste(row, (0, y))
    left = (width - size) // 2
    return col.crop((left, 0, left + size, size))


def composite_on_paper(colour: Image.Image, alpha: Image.Image, paper: Image.Image, size: int) -> Image.Image:
    """Resize extracted layers and composite over the tiled paper."""
    c = colour.resize((size, size), Image.Resampling.LANCZOS)
    a = alpha.resize((size, size), Image.Resampling.LANCZOS)
    p = paper_patch(paper, size).convert("RGBA")

    rgba = c.convert("RGBA")
    rgba.putalpha(a)
    out = Image.alpha_composite(p, rgba)
    return out.convert("RGB")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--crops", type=Path, help="JSON of square crop boxes [x, y, w, h] per master")
    args = ap.parse_args()
    crops = load_crops(args.crops) if args.crops else {}
    if args.crops:
        print(f"Loaded {len(crops)} crop boxes from {args.crops}")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    paper = Image.open(PAPER_PATH).convert("RGB")

    for name in MASTERS:
        src = MASTERS_DIR / name
        if not src.exists():
            print(f"SKIP missing {src}")
            continue
        stem = src.stem
        print(f"Processing {name} ...")
        crop = crops.get(name)
        if args.crops and crop is None:
            print(f"  no crop box for {name}; skipped")
            continue
        colour, alpha = extract_layers(src, crop)
        tag = "-crop" if crop is not None else ""

        for label, px in SCALES.items():
            rendered = composite_on_paper(colour, alpha, paper, px)
            out_path = OUT_DIR / f"{stem}{tag}-{label}.png"
            rendered.save(out_path, "PNG", optimize=True)
            print(f"  wrote {out_path} ({px}px)")

    print("Done.")


if __name__ == "__main__":
    main()

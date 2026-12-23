#!/usr/bin/env python3
"""Runtime layers for the full-screen Wiltglass, cut from the owner-approved master.

Master: artwork/wiltglass/striga-interface.png on main (957bbd2). The master is one flat picture, so
this paints the printed readouts out of the glass, dims the seven opals to their unlit state and
exports each lit opal as its own layer. Nothing else in the picture changes. A clean layered export
from ChatGPT can replace these files without code changes (same names, same 841 x 1870 frame).

Usage: wiltglass_art.py MASTER_PNG [OUT_DIR]   (needs Pillow, numpy, opencv; build-time only)
"""
import sys
import cv2
import numpy as np
from PIL import Image

OUT = sys.argv[2] if len(sys.argv) > 2 else "assets/everwilt/wiltglass"
src = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(np.float32)
H, W = src.shape[:2]
assert (W, H) == (841, 1870), "coordinates below are for the 841 x 1870 master"

# Printed readouts: x0, y0, x1, y1 (060, 4/4, Regular, 00:00.0), glow included.
READOUTS = [(302, 460, 563, 592), (234, 694, 336, 760), (388, 744, 504, 797), (546, 698, 698, 752)]
# Opal centres, top to bottom. Keep in step with OPALS in src/wiltglass/layout.ts.
OPALS = [(144, 410), (128, 494), (127, 576), (128, 658), (129, 740), (131, 822), (132, 906)]
R = 37      # visible stone
CELL = 120  # lit-layer size, halo included

art = src.copy()
rng = np.random.default_rng(7)
for x0, y0, x1, y1 in READOUTS:
    # Fill from the glass just outside the box: a smooth blend of its four edges, plus the glass grain.
    w, h = x1 - x0, y1 - y0
    e = 4
    top = cv2.GaussianBlur(np.median(src[y0 - e:y0, x0:x1], axis=0)[None], (0, 0), 14)[0]
    bot = cv2.GaussianBlur(np.median(src[y1:y1 + e, x0:x1], axis=0)[None], (0, 0), 14)[0]
    lef = cv2.GaussianBlur(np.median(src[y0:y1, x0 - e:x0], axis=1)[None], (0, 0), 14)[0]
    rig = cv2.GaussianBlur(np.median(src[y0:y1, x1:x1 + e], axis=1)[None], (0, 0), 14)[0]
    u = np.linspace(0, 1, w)[None, :, None]
    v = np.linspace(0, 1, h)[:, None, None]
    # Edges near an ornament or rule are brighter than bare glass: never fill brighter than the glass itself.
    cap = np.array([58, 6, 24], np.float32)
    fill = np.minimum(0.5 * ((1 - v) * top[None] + v * bot[None]) + 0.5 * ((1 - u) * lef[:, None] + u * rig[:, None]), cap)
    fill += cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 1.1)[..., None] * np.array([3.5, 0.8, 2.0], np.float32)
    m = np.zeros((h, w), np.float32)
    m[7:-7, 7:-7] = 1
    m = cv2.GaussianBlur(m, (0, 0), 3)[..., None]
    art[y0:y1, x0:x1] = art[y0:y1, x0:x1] * (1 - m) + fill * m

yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
for i, (cx, cy) in enumerate(OPALS, 1):
    d = np.hypot(xx - cx, yy - cy)
    inside = np.clip((R + 1.5 - d) / 3, 0, 1)[..., None]
    # Unlit stone: the same opal, dark and a little desaturated, so its shape and highlight still read.
    grey = src.mean(axis=2, keepdims=True)
    art = art * (1 - inside) + (src * 0.75 + grey * 0.25) * np.array([0.36, 0.17, 0.25], np.float32) * inside
    h2 = CELL // 2
    y0, x0 = cy - h2, cx - h2
    cell = src[y0:y0 + CELL, x0:x0 + CELL]
    dc = d[y0:y0 + CELL, x0:x0 + CELL]
    tint = src[cy - 20:cy + 20, cx - 20:cx + 20].reshape(-1, 3).mean(axis=0)
    a_in = np.clip((R + 1.5 - dc) / 3, 0, 1)
    halo = 0.62 * np.clip((h2 - 1 - dc) / (h2 - 1 - R), 0, 1) ** 2
    a = np.where(dc <= R - 1.5, 1, np.maximum(a_in, halo))
    rgb = np.where(a_in[..., None] > 0, np.minimum(cell * 1.08 + 6, 255) * a_in[..., None] + tint * (1 - a_in[..., None]), tint)
    Image.fromarray(np.dstack([rgb, a * 255]).clip(0, 255).astype(np.uint8), "RGBA").save(f"{OUT}/opal-{i}.png")

Image.fromarray(art.clip(0, 255).astype(np.uint8)).save(f"{OUT}/instrument.webp", quality=93, method=6)

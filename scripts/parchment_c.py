#!/usr/bin/env python3
"""Owner-approved darker C parchment (PR #1, 2026-12-21; assets/everwilt/grimoire/PARCHMENT_C_REVISION.md).

Re-tones the approved C15 masters into the darker sepia/walnut C material. Only colour changes:
each pixel's lightness is mapped onto one sepia ramp sampled from the approved C reference
(edge #451C0C, inner #9D603B, open page #AE7449), so the C15 texture, its seamless tiling and the
C12b opening geometry are kept exactly. Run from the repo root:

    python3 scripts/parchment_c.py

Writes the runtime interior tiles and the two opening page layers, and prints the darkest tone of
the paper tile's content area (the value for colors.pageShade in src/theme.ts).
"""
import io
import subprocess

from PIL import Image

# The opening layers are re-toned from their C12b runtime renders as committed before this change,
# so running the script again gives the same result.
OPENING_SOURCE = 'cb1dafde8a1ad806662a8c788f2d6b6ee0bebfab'

# Sepia ramp, dark to light. t = 0.78 is the darkest tone allowed where text can sit on the page.
RAMP = [
    (0.00, (0x2E, 0x12, 0x07)),
    (0.30, (0x45, 0x1C, 0x0C)),  # C reference: darker edge
    (0.55, (0x6E, 0x3A, 0x1E)),
    (0.70, (0x9D, 0x60, 0x3B)),  # C reference: inner region
    (0.78, (0xA8, 0x6E, 0x45)),
    (0.88, (0xAE, 0x74, 0x49)),  # C reference: open-page centre
    (1.00, (0xBA, 0x80, 0x55)),
]
FACE_MIN = 0.78
# Text never comes closer than 20 dp to the page edge (App content padding). On screens up to 600 dp
# wide that is at least 3.5% of the stretched tile, so edge ageing is confined to the outer 3.5%.
CONTENT = (0.035, 0.965)


def ramp(t: float) -> tuple[int, int, int]:
    t = min(1.0, max(0.0, t))
    for (t0, c0), (t1, c1) in zip(RAMP, RAMP[1:]):
        if t <= t1:
            f = (t - t0) / (t1 - t0)
            return tuple(round(a + (b - a) * f) for a, b in zip(c0, c1))  # type: ignore[return-value]
    return RAMP[-1][1]


def luma(p) -> float:
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]


def retone(src: Image.Image, lo: float, hi: float, t_lo: float, t_hi: float, edge=None) -> Image.Image:
    """Map lightness lo..hi onto ramp t_lo..t_hi (extrapolated outside), keeping alpha.
    edge(x01) -> extra darkening (subtracted from t) by horizontal position, for aged edges."""
    im = src.convert('RGBA')
    w, h = im.size
    px = im.load()
    out = Image.new('RGBA', (w, h))
    po = out.load()
    for x in range(w):
        dx = edge(x / (w - 1)) if edge else 0.0
        for y in range(h):
            r, g, b, a = px[x, y]
            t = t_lo + (t_hi - t_lo) * (luma((r, g, b)) - lo) / (hi - lo) - dx
            po[x, y] = (*ramp(t), a)
    return out


def tile_edge(x: float) -> float:
    """Deeply aged, compressed brown edges, within the outer 3.5% only (x only: tiling stays seamless)."""
    d = min(x - 0.0, 1.0 - x) / CONTENT[0]
    return 0.0 if d >= 1 else 0.30 * (1 - d) ** 2


def content_luma_range(im: Image.Image) -> tuple[float, float]:
    rgb = im.convert('RGB')
    w, h = rgb.size
    px = rgb.load()
    x0, x1 = int(w * CONTENT[0]) + 1, int(w * CONTENT[1]) - 1
    ys = [luma(px[x, y]) for x in range(x0, x1) for y in range(h)]
    return min(ys), max(ys)


def darkest_content(im: Image.Image) -> tuple[int, int, int]:
    rgb = im.convert('RGB')
    w, h = rgb.size
    px = rgb.load()
    x0, x1 = int(w * CONTENT[0]) + 1, int(w * CONTENT[1]) - 1
    return min((px[x, y] for x in range(x0, x1) for y in range(h)), key=luma)


def from_git(path: str) -> Image.Image:
    data = subprocess.run(['git', 'show', f'{OPENING_SOURCE}:{path}'], check=True, capture_output=True).stdout
    return Image.open(io.BytesIO(data))


def save_png(im: Image.Image, path: str) -> None:
    im.convert('RGB').save(path, optimize=True)


def main() -> None:
    paper = Image.open('assets/everwilt/c15/paper-tile@3x.png')
    lo, hi = content_luma_range(paper)
    new_paper = retone(paper, lo, hi, FACE_MIN, 1.0, tile_edge)
    save_png(new_paper, 'assets/everwilt/interior/paper@3x.png')

    # Page edge strip: the compressed page block, much darker than the face.
    edge = Image.open('assets/everwilt/c15/page-edge-tile@3x.png')
    elo, ehi = content_luma_range(edge)
    save_png(retone(edge, elo, ehi, 0.22, 0.60), 'assets/everwilt/interior/page-edge@3x.png')
    # The stitched binding is already dark leather; it is kept as approved.

    # Opening layers (C12b geometry kept): the first page's cream centre becomes the page face,
    # its rim the aged edge, so the opening hands over to the interior in the same material.
    first = from_git('assets/everwilt/opening/first-page.webp')
    flo, fhi = 150.0, 235.0
    retone(first, flo, fhi, 0.40, 1.0).save('assets/everwilt/opening/first-page.webp', lossless=False, quality=90)
    pages = from_git('assets/everwilt/opening/page-edges.webp')
    retone(pages, 120.0, 235.0, 0.15, 0.62).save('assets/everwilt/opening/page-edges.webp', lossless=False, quality=90)

    r, g, b = darkest_content(Image.open('assets/everwilt/interior/paper@3x.png'))
    print(f'paper content luma {lo:.1f}..{hi:.1f}; darkest content tone #{r:02X}{g:02X}{b:02X}')


if __name__ == '__main__':
    main()

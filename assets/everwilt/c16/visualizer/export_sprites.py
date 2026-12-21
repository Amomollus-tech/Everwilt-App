#!/usr/bin/env python3
"""Build-time crop of C16 transparent atlas cells. Requires Pillow locally, no app dependency."""
import json
from pathlib import Path
from PIL import Image
root = Path(__file__).resolve().parent
manifest = json.loads((root / "manifest.json").read_text())
out = root / "sprites"
out.mkdir(exist_ok=True)
images = {}
for spec in manifest["sprites"]:
    atlas = spec["atlas"]
    if atlas not in images:
        images[atlas] = Image.open(root / atlas).convert("RGBA")
    x, y, w, h = spec["cropPx"]
    img = images[atlas].crop((x, y, x+w, y+h))
    assert img.size == (w, h)
    assert img.getchannel("A").getextrema()[0] == 0
    assert img.getchannel("A").getextrema()[1] > 0
    img.save(out / spec["file"], optimize=True)
print(f"Exported {len(manifest['sprites'])} independent sprites to {out}")

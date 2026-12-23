#!/usr/bin/env python3
"""Cuts the recorded Wiltglass voices from the owner-supplied Freesound originals (both CC0).

Only cut and stored as 16-bit mono: no EQ, pitch change, added sound or level change.
Usage: wiltglass_samples.py HEARTBEAT_WAV DEEP_808_WAV [OUT_DIR]
"""
import hashlib
import sys
import wave
import numpy as np

OUT = sys.argv[3] if len(sys.argv) > 3 else "modules/everwilt-wiltglass/android/src/main/resources/wiltglass"
SHA = {
    "heartbeat": "757c128511e91b0b5b16fb8f9624df0026a87563cd85017485c40d36c446d988",
    "deep808": "60e1b0b50e988b78eacb03891668a2a9e641a4049c3bf6269cf513348d6aa030",
}


def read(path, name):
    assert hashlib.sha256(open(path, "rb").read()).hexdigest() == SHA[name], f"{name}: not the approved file"
    w = wave.open(path)
    assert w.getframerate() == 44100
    raw, ch, width = w.readframes(w.getnframes()), w.getnchannels(), w.getsampwidth()
    if width == 2:
        x = np.frombuffer(raw, "<i2").astype(np.int32)
    else:
        b = np.frombuffer(raw, np.uint8).reshape(-1, 3).astype(np.int32)
        x = b[:, 0] | b[:, 1] << 8 | b[:, 2] << 16
        x = np.where(x >= 1 << 23, x - (1 << 24), x)
        x = np.clip(np.round(x / 256), -32768, 32767).astype(np.int32)
    return x.reshape(-1, ch)[:, 0]  # the heartbeat's two channels are identical


def write(name, x):
    with wave.open(f"{OUT}/{name}.wav", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(44100)
        w.writeframes(x.astype("<i2").tobytes())
    print(f"{name}: {len(x)} frames, {len(x) / 44100:.3f} s, peak {abs(x).max() / 32768:.3f}")


# The third beat (2.1 to 2.55 s): the clearest dub, with digital silence before, between and after.
h = read(sys.argv[1], "heartbeat")
seg = h[round(2.05 * 44100):round(2.62 * 44100)]
loud = np.flatnonzero(abs(seg) > 0.01 * abs(seg).max())
gaps = np.flatnonzero(np.diff(loud) > 0.04 * 44100)
assert len(gaps) == 1, "expected exactly a lub and a dub"
lub0, lub1, dub0, dub1 = loud[0], loud[gaps[0]], loud[gaps[0] + 1], loud[-1]
pad = round(0.004 * 44100)
write("heart-lub", seg[lub0 - pad:lub1 + 3 * pad])
write("heart-dub", seg[dub0 - pad:dub1 + 3 * pad])
print(f"dub starts {(dub0 - lub0) / 44.1:.1f} ms after lub ({dub0 - lub0} frames)")
write("deep808", read(sys.argv[2], "deep808"))

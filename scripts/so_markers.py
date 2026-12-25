#!/usr/bin/env python3
"""List hints of statically linked third-party code in each native library of an APK.

Standard library only, no network. Runs in CI after the release APK is built.

  python3 scripts/so_markers.py --apk APP.apk --out FILE

For every entry lib/<abi>/<name>.so of the APK it writes one line,

  <abi>/<name>.so: <marker>; <marker>; ...

naming each MARKERS entry whose pattern occurs in the library's bytes (the same
printable text `strings` would show: every pattern only matches printable ASCII
of 5 characters or more). A versioned marker keeps the version it found, for
example "libjpeg-turbo 2.1.5.1". A library with no marker ends with ": (none)".
Lines are sorted by ABI and name, markers by label, so the same APK always
gives the same file; counts are left out on purpose (they change with code).

A marker is a lead for the third-party notices, not proof: a component can be
linked in without leaving a string (symbols hidden or stripped), and a string
can come from a header without the library's own code. The notices only use a
marker together with the build evidence recorded beside it.

Exit status: 0 written, 2 the APK can't be read or has no native libraries.
"""

from __future__ import annotations

import argparse
import re
import sys
import zipfile
from pathlib import Path

LIB_ENTRY = re.compile(r"^lib/(?P<abi>[^/]+)/(?P<name>[^/]+\.so)$")

# (label, pattern). A pattern with a group named "v" or "w" adds the version it captured to the label.
# Mangled C++ names (Itanium ABI: <length><name>) mark a namespace's code: "5folly" is folly::,
# "3fmt3v11" fmt::v11::. API names mark C libraries.
MARKERS: list[tuple[str, re.Pattern[bytes]]] = [
    ("libjpeg-turbo", re.compile(rb"libjpeg-turbo version (?P<v>[0-9]+(?:\.[0-9]+)+)")),
    ("libjpeg API", re.compile(rb"jpeg_(?:CreateDecompress|CreateCompress|std_error|read_header)")),
    ("TurboJPEG API", re.compile(rb"tj(?:InitDecompress|InitCompress|Decompress2|Transform)")),
    ("libpng", re.compile(rb"libpng version (?P<v>[0-9]+(?:\.[0-9]+)+)")),
    ("libpng API", re.compile(rb"png_(?:create_read_struct|create_write_struct|read_info)")),
    ("giflib API", re.compile(rb"(?:DGifOpen|DGifSlurp|EGifOpen|GifErrorString)")),
    ("libwebp API", re.compile(rb"(?:WebPDecode|WebPGetInfo|WebPGetFeatures|WebPAnimDecoder|WebPDemux"
                               rb"|WebPEncode|WebPGetDecoderVersion)")),
    ("folly", re.compile(rb"5folly")),
    ("double-conversion", re.compile(rb"double_conversion")),
    # fmt's inline namespace v<N>: "2v9" or "3v11" (the length prefix says how many digits).
    ("fmt", re.compile(rb"3fmt(?:2v(?P<v>[0-9])|3v(?P<w>[0-9]{2}))")),
    ("boost", re.compile(rb"5boost")),
    ("fast_float", re.compile(rb"10fast_float")),
    ("glog", re.compile(rb"(?i)(?<![a-z0-9])glog(?![a-z0-9])")),
    ("gflags", re.compile(rb"(?i)(?<![a-z0-9])gflags(?![a-z0-9])")),
    ("google:: (glog or gflags)", re.compile(rb"6google")),
]
PRINTABLE = re.compile(rb"[\x20-\x7e]{5,}")
HEADER = [
    "# Hints of statically linked third-party code in each native library of the release APK",
    "# (printable strings matching scripts/so_markers.py MARKERS; a lead, not proof). Generated in",
    "# CI by scripts/so_markers.py; do not edit by hand.",
]


class ApkError(Exception):
    pass


def markers_in(data: bytes) -> list[str]:
    """The sorted marker labels (with versions) found in the printable runs of `data`."""
    found: set[str] = set()
    for run in PRINTABLE.finditer(data):
        text = run.group(0)
        for label, pattern in MARKERS:
            for m in pattern.finditer(text):
                groups = m.groupdict()
                v = groups.get("v") or groups.get("w")
                found.add(f"{label} {v.decode('ascii')}" if v else label)
    return sorted(found)


def render(rows: list[tuple[str, str, list[str]]]) -> str:
    lines = list(HEADER)
    for abi, name, found in rows:
        lines.append(f"{abi}/{name}: {'; '.join(found) if found else '(none)'}")
    return "\n".join(lines) + "\n"


def scan_apk(apk: Path) -> str:
    try:
        zf = zipfile.ZipFile(apk)
    except (OSError, zipfile.BadZipFile) as e:
        raise ApkError(f"can't read {apk}: {e}") from e
    with zf:
        entries = sorted((m["abi"], m["name"], e) for e in zf.namelist() if (m := LIB_ENTRY.match(e)))
        if not entries:
            raise ApkError(f"{apk} has no lib/<abi>/*.so entries")
        return render([(abi, name, markers_in(zf.read(entry))) for abi, name, entry in entries])


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apk", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args(argv)
    try:
        text = scan_apk(args.apk)
    except ApkError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    args.out.write_text(text, encoding="utf-8")
    print(f"Wrote {args.out} ({len(text.splitlines()) - len(HEADER)} native libraries)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

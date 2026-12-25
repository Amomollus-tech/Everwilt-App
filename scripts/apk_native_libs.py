#!/usr/bin/env python3
"""List the native libraries inside an APK and the shared libraries each one needs.

Standard library plus `readelf` (binutils), no network. Runs in CI after the
release APK is built, so the third-party notices can be checked against what
actually ships (for example whether OpenSSL's libcrypto is its own .so or is
linked into another one).

  python3 scripts/apk_native_libs.py --apk APP.apk --out FILE [--readelf PATH]

For every entry lib/<abi>/<name>.so of the APK it writes one line,

  <abi>/<name>.so: <needed>, <needed>, ...

where the needed names are the ELF DT_NEEDED entries (`readelf -d`), sorted.
A library that needs nothing ends with ": (none)". Lines are sorted by ABI and
name, so the same APK always gives the same file. Sizes and hashes are left out
on purpose: they change with every code change, the list does not.

Exit status: 0 written, 2 the APK can't be read, has no native libraries, or
readelf fails on one of them.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

LIB_ENTRY = re.compile(r"^lib/(?P<abi>[^/]+)/(?P<name>[^/]+\.so)$")
NEEDED = re.compile(r"\(NEEDED\)\s+Shared library: \[(?P<lib>[^\]]+)\]")
HEADER = [
    "# Native libraries in the release APK (lib/<abi>/*.so) and the shared libraries each one",
    "# needs (ELF DT_NEEDED, from readelf -d). Generated in CI by scripts/apk_native_libs.py;",
    "# do not edit by hand.",
]


class ApkError(Exception):
    pass


def native_entries(names: list[str]) -> list[tuple[str, str, str]]:
    """(abi, name, entry) for every lib/<abi>/<name>.so entry, sorted by abi then name."""
    out = []
    for entry in names:
        m = LIB_ENTRY.match(entry)
        if m:
            out.append((m["abi"], m["name"], entry))
    return sorted(out)


def parse_needed(readelf_output: str) -> list[str]:
    return sorted({m["lib"] for m in NEEDED.finditer(readelf_output)})


def needed_of(path: Path, readelf: str) -> list[str]:
    try:
        res = subprocess.run([readelf, "-d", "--wide", str(path)], capture_output=True, text=True, check=False)
    except OSError as e:
        raise ApkError(f"can't run {readelf}: {e}") from e
    if res.returncode != 0:
        raise ApkError(f"{readelf} failed on {path.name}: {res.stderr.strip()}")
    return parse_needed(res.stdout)


def render(rows: list[tuple[str, str, list[str]]]) -> str:
    lines = list(HEADER)
    for abi, name, needed in rows:
        lines.append(f"{abi}/{name}: {', '.join(needed) if needed else '(none)'}")
    return "\n".join(lines) + "\n"


def list_apk(apk: Path, readelf: str = "readelf") -> str:
    try:
        zf = zipfile.ZipFile(apk)
    except (OSError, zipfile.BadZipFile) as e:
        raise ApkError(f"can't read {apk}: {e}") from e
    rows = []
    with zf, tempfile.TemporaryDirectory() as tmp:
        entries = native_entries(zf.namelist())
        if not entries:
            raise ApkError(f"{apk} has no lib/<abi>/*.so entries")
        for i, (abi, name, entry) in enumerate(entries):
            target = Path(tmp) / f"{i}-{PurePosixPath(name).name}"
            target.write_bytes(zf.read(entry))
            rows.append((abi, name, needed_of(target, readelf)))
    return render(rows)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apk", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--readelf", default="readelf")
    args = ap.parse_args(argv)
    try:
        text = list_apk(args.apk, args.readelf)
    except ApkError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    args.out.write_text(text, encoding="utf-8")
    print(f"Wrote {args.out} ({len(text.splitlines()) - len(HEADER)} native libraries)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

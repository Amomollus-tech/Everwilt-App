#!/usr/bin/env python3
"""Collect the licence files of third-party C/C++ code linked into the APK's native libraries.

Standard library only. `--fetch` needs the network, so it runs in CI only.

  python3 scripts/static_licences.py [--toml FILE] [--markers FILE]
        check SOURCES against the build: each version against React Native's
        gradle/libs.versions.toml (when given), the Gradle tree committed in
        docs/notices/android-runtime-classpath.txt, and the APK's markers file
        (scripts/so_markers.py output, when given). A mismatch is an error.
  python3 scripts/static_licences.py ... --fetch --out FILE
        also download every listed licence file at the recorded tag from
        raw.githubusercontent.com and write them to FILE, one entry per file:

          ===== <component> <version>: <repo>@<tag>/<path>
          <text>

        A file that can't be fetched gets "(not fetched: <reason>)" as its text,
        so a wrong path or a file the tag doesn't have shows up in the output
        instead of being guessed. Texts are normalised like the other licence
        files (LF line endings, outer blank lines stripped).

SOURCES is recorded by hand: which components' code React Native, Fresco and the
rest compile into the shipped .so files is decided in generate_notices.py from
build evidence, not here. This only fetches the texts at tags matching the
versions the build uses, so the notices can quote them.

Exit status: 0 ok (fetch failures are reported, not fatal), 1 a version doesn't
match the build, 2 bad arguments or an unreadable input.
"""

from __future__ import annotations

import argparse
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from generate_notices import NoticeError, parse_android_tree, parse_toml_versions  # noqa: E402
TREE = ROOT / "docs" / "notices" / "android-runtime-classpath.txt"

# component, version, where the build states that version, and the licence files at the tag.
#   toml:   key in React Native's gradle/libs.versions.toml
#   maven:  group:artifact in the committed Gradle tree
#   marker: label in the markers file (scripts/so_markers.py), "<label> <version>"
#   pinned_by: group:artifact:version in the committed Gradle tree whose build vendors this version
SOURCES: list[dict] = [
    {"component": "libjpeg-turbo", "version": "2.1.5.1", "marker": "libjpeg-turbo",
     "repo": "libjpeg-turbo/libjpeg-turbo", "tag": "2.1.5.1", "files": ["LICENSE.md", "README.ijg"]},
    {"component": "Fresco", "version": "3.6.0", "maven": "com.facebook.fresco:fresco",
     "repo": "facebook/fresco", "tag": "v3.6.0", "files": ["LICENSE"]},
    # Vendored by Fresco 3.6.0's static-webp module (its jni/third-party/libwebp-1.3.2 and
    # libpng-1.6.37 folders, CI run 51719702124), so these versions move with Fresco's.
    {"component": "libwebp", "version": "1.3.2", "pinned_by": "com.facebook.fresco:fresco:3.6.0",
     "repo": "webmproject/libwebp", "tag": "v1.3.2", "files": ["COPYING", "PATENTS"]},
    {"component": "libpng", "version": "1.6.37", "pinned_by": "com.facebook.fresco:fresco:3.6.0",
     "repo": "pnggroup/libpng", "tag": "v1.6.37", "files": ["LICENSE"]},
    {"component": "boost", "version": "1_83_0", "toml": "boost",
     "repo": "boostorg/boost", "tag": "boost-1.83.0", "files": ["LICENSE_1_0.txt"]},
    {"component": "double-conversion", "version": "1.1.6", "toml": "doubleconversion",
     "repo": "google/double-conversion", "tag": "v1.1.6", "files": ["LICENSE", "COPYING"]},
    {"component": "fast_float", "version": "8.0.0", "toml": "fastFloat",
     "repo": "fastfloat/fast_float", "tag": "v8.0.0",
     "files": ["LICENSE-APACHE", "LICENSE-MIT", "LICENSE-BOOST"]},
    {"component": "fmt", "version": "11.0.2", "toml": "fmt",
     "repo": "fmtlib/fmt", "tag": "11.0.2", "files": ["LICENSE"]},
    {"component": "folly", "version": "2024.11.18.00", "toml": "folly",
     "repo": "facebook/folly", "tag": "v2024.11.18.00", "files": ["LICENSE"]},
    {"component": "glog", "version": "0.3.5", "toml": "glog",
     "repo": "google/glog", "tag": "v0.3.5", "files": ["COPYING"]},
    {"component": "gflags", "version": "2.2.0", "toml": "gflags",
     "repo": "gflags/gflags", "tag": "v2.2.0", "files": ["COPYING.txt"]},
]
SAFE = re.compile(r"^[A-Za-z0-9._/-]+$")
HEADER = [
    "# Licence files of third-party C/C++ code in the APK's native libraries, at the tag matching",
    "# the version the build uses (scripts/static_licences.py SOURCES). Generated in CI by",
    "# scripts/static_licences.py --fetch; do not edit by hand.",
]

Fetcher = Callable[[str], bytes]


class SourceError(Exception):
    pass


def tree_versions(text: str) -> dict[str, set[str]]:
    """group:artifact -> resolved versions, from a Gradle dependencies tree (read as the notices read it)."""
    out: dict[str, set[str]] = {}
    for coord in parse_android_tree(text):
        ga, _, v = coord.rpartition(":")
        out.setdefault(ga, set()).add(v)
    return out


def marker_labels(text: str) -> set[str]:
    found: set[str] = set()
    for ln in text.splitlines():
        if ln.startswith("#") or ": " not in ln:
            continue
        rest = ln.split(": ", 1)[1]
        if rest != "(none)":
            found.update(rest.split("; "))
    return found


def check_sources(toml: dict[str, str] | None, tree: dict[str, set[str]],
                  markers: set[str] | None) -> list[str]:
    """Every way SOURCES disagrees with the build; empty when it matches."""
    problems = []
    for s in SOURCES:
        for key in ("repo", "tag", *s["files"]):
            value = s.get(key, key)
            if not SAFE.match(value) or ".." in value:
                problems.append(f"{s['component']}: unsafe path part {value!r}")
        if "toml" in s and toml is not None:
            got = toml.get(s["toml"])
            if got != s["version"]:
                problems.append(f"{s['component']}: libs.versions.toml {s['toml']} is {got!r}, "
                                f"SOURCES has {s['version']!r}")
        if "maven" in s:
            got_v = tree.get(s["maven"], set())
            if got_v != {s["version"]}:
                problems.append(f"{s['component']}: the Gradle tree resolves {s['maven']} to "
                                f"{sorted(got_v) or 'nothing'}, SOURCES has {s['version']!r}")
        if "pinned_by" in s:
            ga, _, v = s["pinned_by"].rpartition(":")
            if tree.get(ga, set()) != {v}:
                problems.append(f"{s['component']}: recorded as pinned by {s['pinned_by']}, the Gradle tree "
                                f"resolves {ga} to {sorted(tree.get(ga, set())) or 'nothing'}")
        if "marker" in s and markers is not None:
            if f"{s['marker']} {s['version']}" not in markers:
                problems.append(f"{s['component']}: no native library has the marker "
                                f"'{s['marker']} {s['version']}'")
    return problems


def normalise(data: bytes) -> str:
    return data.decode("utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n").strip("\n")


def url_of(repo: str, tag: str, path: str) -> str:
    return f"https://raw.githubusercontent.com/{repo}/{tag}/{path}"


def http_fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "everwilt-notices"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def collect(fetch: Fetcher) -> tuple[str, int]:
    """The texts file and how many files could not be fetched."""
    lines, missing = list(HEADER), 0
    for s in SOURCES:
        for path in s["files"]:
            try:
                text = normalise(fetch(url_of(s["repo"], s["tag"], path)))
            except urllib.error.HTTPError as e:
                text, missing = f"(not fetched: HTTP {e.code})", missing + 1
            except (urllib.error.URLError, OSError, TimeoutError) as e:
                text, missing = f"(not fetched: {type(e).__name__})", missing + 1
            lines.append(f"===== {s['component']} {s['version']}: {s['repo']}@{s['tag']}/{path}")
            lines.append(text)
    return "\n".join(lines) + "\n", missing


def main(argv: list[str] | None = None, fetch: Fetcher = http_fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--toml", type=Path)
    ap.add_argument("--markers", type=Path)
    ap.add_argument("--tree", type=Path, default=TREE)
    ap.add_argument("--fetch", action="store_true")
    ap.add_argument("--out", type=Path)
    args = ap.parse_args(argv)
    if args.fetch != (args.out is not None):
        print("error: --fetch and --out go together", file=sys.stderr)
        return 2
    try:
        toml = parse_toml_versions(args.toml.read_text(encoding="utf-8")) if args.toml else None
        markers = marker_labels(args.markers.read_text(encoding="utf-8")) if args.markers else None
        tree = tree_versions(args.tree.read_text(encoding="utf-8"))
    except (OSError, NoticeError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    problems = check_sources(toml, tree, markers)
    for p in problems:
        print(f"error: {p}", file=sys.stderr)
    if problems:
        return 1
    print(f"SOURCES match the build ({len(SOURCES)} components"
          f"{'' if toml is not None else '; libs.versions.toml not checked'}"
          f"{'' if markers is not None else '; markers not checked'})")
    if args.fetch:
        text, missing = collect(fetch)
        args.out.write_text(text, encoding="utf-8")
        total = sum(len(s["files"]) for s in SOURCES)
        print(f"Wrote {args.out} ({total - missing} of {total} licence files fetched)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

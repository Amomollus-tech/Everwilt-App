#!/usr/bin/env python3
"""Collect the LICENSE and NOTICE files shipped inside each Android library.

Standard library only, no network. Runs in CI after the Gradle build, when the
jar or AAR of every resolved library is in the Gradle cache.

  python3 scripts/maven_licence_files.py --out FILE [--tree FILE] [--cache DIR] [--search DIR ...]

For each library in the Gradle releaseRuntimeClasspath tree (default: the
committed docs/notices/android-runtime-classpath.txt) it finds the library's
jar or AAR in the Gradle cache (files-2.1 layout) or, failing that, in a Maven
layout under a directory given with --search. When the cache holds only
classified archives (react-android-0.81.5-release.aar) it takes the release
one, else the only one (sources and javadoc never count), else the one archive
in the same folder that the java-runtime variants of the library's Gradle
.module file name (okio 2.9.0's okio-jvm-2.9.0.jar); a library still
without an archive is listed with what the cache holds for it instead. It reads every entry whose file
name starts with LICENSE, LICENCE, NOTICE or COPYING (any case, any folder of
the archive); inside an AAR it also reads the same entries of classes.jar and
of any jar under libs/.

Texts are decoded as UTF-8 (undecodable bytes replaced), line endings are
normalised to LF and surrounding blank lines are stripped, so the output does
not depend on how a file was packed. Each text's heading ends with
the first 12 hex digits of its SHA-256; a text identical to one already written
is not repeated, and its heading is followed by a pointer to the first copy.
Libraries are written in coordinate order (as parse_android_tree sorts them),
entries in name order, so the same inputs always give the same file.

The output starts with the libraries that have no archive or no licence file.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import io
import json
import os
import re
import sys
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("generate_notices", ROOT / "scripts" / "generate_notices.py")
gn = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gn)

DEFAULT_CACHE = Path.home() / ".gradle" / "caches" / "modules-2" / "files-2.1"
LICENCE_ENTRY = re.compile(r"^(licen[cs]es?|notices?|copying)([._-].*)?$", re.IGNORECASE)
INNER_JAR = re.compile(r"^(classes\.jar|libs/[^/]+\.jar)$")
ARCHIVE_EXTS = (".aar", ".jar")


def is_licence_entry(name: str) -> bool:
    if name.endswith("/"):
        return False
    base = PurePosixPath(name).name
    if base.lower().endswith((".class", ".kt", ".java")):
        return False
    return bool(LICENCE_ENTRY.match(base))


def normalise(data: bytes) -> str:
    text = data.decode("utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n")
    return text.strip("\n").rstrip()


def entries(zf: zipfile.ZipFile, prefix: str = "") -> list[tuple[str, str]]:
    """(entry path, normalised text) of the licence files of one archive, by name."""
    out = []
    for name in sorted(zf.namelist()):
        if is_licence_entry(name):
            out.append((prefix + name, normalise(zf.read(name))))
        elif not prefix and INNER_JAR.match(name):
            try:
                with zipfile.ZipFile(io.BytesIO(zf.read(name))) as inner:
                    out += entries(inner, prefix=name + "!/")
            except zipfile.BadZipFile:
                pass
    return sorted(out)


def module_file_archives(files: list[Path], a: str, v: str) -> list[Path]:
    """Archives in `files` that the java-runtime variants of <a>-<v>.module name (one per name)."""
    module = next((f for f in files if f.name == f"{a}-{v}.module"), None)
    if module is None:
        return []
    try:
        variants = json.loads(module.read_text(encoding="utf-8")).get("variants", [])
    except (OSError, ValueError, UnicodeDecodeError, AttributeError):
        return []
    if not isinstance(variants, list):
        return []
    runtime = [x for x in variants if isinstance(x, dict) and isinstance(x.get("attributes"), dict)
               and x["attributes"].get("org.gradle.usage") == "java-runtime"]
    by_name = {f.name: f for f in files}
    out: dict[str, Path] = {}
    for variant in runtime:
        for entry in variant.get("files") or []:
            # Gradle caches a file under its "name"; "url" is where it was downloaded from and
            # can differ (okio 2.9.0: name okio-jvm-2.9.0.jar, url okio-2.9.0.jar).
            name = entry.get("name") if isinstance(entry, dict) else None
            if (isinstance(name, str) and name.endswith(ARCHIVE_EXTS)
                    and not name[:-4].endswith(("-sources", "-javadoc")) and name in by_name):
                out[name] = by_name[name]
    return [out[k] for k in sorted(out)]


def describe_module_file(path: Path) -> str:
    """One line on a Gradle .module file's variants, for the CI log: name [usage] -> files or redirect."""
    try:
        variants = json.loads(path.read_text(encoding="utf-8")).get("variants", [])
    except (OSError, ValueError, UnicodeDecodeError, AttributeError):
        return f"{path.name}: not readable as JSON"
    out = []
    for x in variants if isinstance(variants, list) else []:
        if not isinstance(x, dict):
            continue
        attrs = x.get("attributes") if isinstance(x.get("attributes"), dict) else {}
        at = x.get("available-at") if isinstance(x.get("available-at"), dict) else None
        if at:
            target = "available-at " + ":".join(str(at.get(k, "?")) for k in ("group", "module", "version"))
        else:
            target = ", ".join(f"{f.get('name')} (url {f.get('url')})" for f in x.get("files") or []
                               if isinstance(f, dict)) or "no files"
        out.append(f"{x.get('name', '?')} [{attrs.get('org.gradle.usage', '?')}] -> {target}")
    return f"{path.name}: " + ("; ".join(out) or "no variants")


class ArchiveFinder:
    def __init__(self, cache: Path, search: list[Path]):
        self.cache = cache
        self.index: dict[str, list[Path]] = {}
        for d in search:
            for dirpath, _dirs, files in os.walk(d):
                for f in files:
                    if f.endswith(ARCHIVE_EXTS):
                        self.index.setdefault(f, []).append(Path(dirpath) / f)

    def find(self, g: str, a: str, v: str) -> Path | None:
        names = [f"{a}-{v}{ext}" for ext in ARCHIVE_EXTS]
        base = self.cache / g / a / v
        if base.is_dir():
            files = sorted(f for sub in sorted(base.iterdir()) if sub.is_dir() for f in sub.iterdir() if f.is_file())
            for name in names:
                for f in files:
                    if f.name == name:
                        return f
            # Some libraries publish only classified archives (react-android-0.81.5-release.aar).
            # Take the release one, else the only one; never sources or javadoc.
            classified = [f for f in files if f.name.startswith(f"{a}-{v}-") and f.name.endswith(ARCHIVE_EXTS)
                          and not f.stem.endswith(("-sources", "-javadoc"))]
            for f in classified:
                if f.stem == f"{a}-{v}-release":
                    return f
            if len({f.name for f in classified}) == 1:
                return classified[0]
            # A Gradle module file can name an archive of another name in the same folder
            # (okio 2.9.0's okio-jvm-2.9.0.jar). Take it when its java-runtime variants name exactly
            # one; a variant redirected to another module ("available-at") is not followed,
            # because that module is in the tree in its own right.
            named = module_file_archives(files, a, v)
            if len(named) == 1:
                return named[0]
        for name in names:
            for p in sorted(self.index.get(name, [])):
                # Maven layout: .../<group path>/<artifact>/<version>/<artifact>-<version>.<ext>
                if p.parent.name == v and p.parent.parent.name == a:
                    return p
        return None

    def why_missing(self, g: str, a: str, v: str) -> str:
        """A note for a library without an archive: what the cache holds for it instead."""
        base = self.cache / g / a / v
        if not base.is_dir():
            return " (not in the Gradle cache)"
        names = sorted({f.name for sub in base.iterdir() if sub.is_dir() for f in sub.iterdir() if f.is_file()})
        return f" (cache holds: {', '.join(names) or 'nothing'})"


def collect(tree: Path, cache: Path, search: list[Path]) -> tuple[str, dict[str, int]]:
    finder = ArchiveFinder(cache, search)
    no_archive, no_file, parts = [], [], []
    first_seen: dict[str, str] = {}
    counts = {"libraries": 0, "with files": 0, "texts": 0, "distinct texts": 0}
    for c in gn.parse_android_tree(tree.read_text(encoding="utf-8")):
        counts["libraries"] += 1
        g, a, v = c.split(":")
        licence = gn.maven_license(g)  # an unrecorded group is an error, as in the notices
        path = finder.find(g, a, v)
        if path is None:
            no_archive.append(c + finder.why_missing(g, a, v))
            for module in sorted(finder.cache.glob(f"{g}/{a}/{v}/*/{a}-{v}.module"))[:1]:
                print(f"no archive for {c}: {describe_module_file(module)}", file=sys.stderr)
            continue
        try:
            with zipfile.ZipFile(path) as zf:
                found = entries(zf)
        except zipfile.BadZipFile:
            no_archive.append(f"{c} (not a readable archive: {path.name})")
            continue
        if not found:
            no_file.append(c)
            continue
        counts["with files"] += 1
        for entry, text in found:
            counts["texts"] += 1
            digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
            head = f"===== {c} ({licence}): {path.name}!/{entry} [{digest}]"
            if digest in first_seen:
                parts += [head, f"(same text as {first_seen[digest]})", ""]
            else:
                first_seen[digest] = f"{c} {entry}"
                counts["distinct texts"] += 1
                parts += [head, text, ""]
    header = ["Android library licence files, collected from the Gradle cache by scripts/maven_licence_files.py.",
              f"Libraries without an archive: {len(no_archive)}"]
    header += [f"  - {x}" for x in no_archive]
    header.append(f"Libraries without a licence file in the archive: {len(no_file)}")
    header += [f"  - {x}" for x in no_file]
    counts["no archive"] = len(no_archive)
    counts["no file"] = len(no_file)
    return "\n".join(header + ["", ""] + parts), counts


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--tree", type=Path, default=ROOT / gn.ANDROID_TREE)
    ap.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    ap.add_argument("--search", type=Path, action="append", default=[])
    args = ap.parse_args(argv)
    try:
        text, counts = collect(args.tree, args.cache, args.search)
    except (gn.NoticeError, OSError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    args.out.write_text(text, encoding="utf-8")
    print(f"Wrote {args.out}: " + ", ".join(f"{k} {counts[k]}" for k in counts))
    return 0


if __name__ == "__main__":
    sys.exit(main())

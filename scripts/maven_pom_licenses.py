#!/usr/bin/env python3
"""Report the licence each Android library's own POM declares.

Standard library only, no network. Runs in CI after the Gradle build, when the
POMs of every resolved library are in the Gradle cache.

  python3 scripts/maven_pom_licenses.py [--tree FILE] [--cache DIR] [--search DIR ...]

For each library in the Gradle releaseRuntimeClasspath tree (default: the
committed docs/notices/android-runtime-classpath.txt) it finds the library's
POM in the Gradle cache (files-2.1 layout) or, failing that, in a directory
given with --search (any layout; every *.pom under it is indexed by file name).
It reads the <licenses> element; when the POM has none, it follows <parent>
POMs (up to 8 levels). Each library is then compared with the licence recorded
by hand in generate_notices.MAVEN_GROUP_LICENSES, by family (Apache, MIT, BSD,
Bouncy Castle):

  match         the POM's licence is the recorded family
  differs       the POM names a licence of another family
  unclassified  the POM names a licence this script can't place in a family
  no-licence    neither the POM nor its parents declare a licence
  no-pom        the POM was not found
  no-parent-pom the POM declares no licence and a parent POM was not found

The report is informational: the exit code is 0 unless the inputs can't be read.
Between POM_LICENSES_BEGIN and POM_LICENSES_END it prints one tab-separated
line per library (coordinate, status, recorded licence, POM licences, the POM
that declared them) for the lead to copy from the job log.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("generate_notices", ROOT / "scripts" / "generate_notices.py")
gn = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gn)

DEFAULT_CACHE = Path.home() / ".gradle" / "caches" / "modules-2" / "files-2.1"
MAX_PARENTS = 8


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(el: ET.Element, name: str) -> ET.Element | None:
    for c in el:
        if _local(c.tag) == name:
            return c
    return None


def _text(el: ET.Element | None, name: str) -> str:
    c = _child(el, name) if el is not None else None
    return (c.text or "").strip() if c is not None else ""


def read_pom(path: Path) -> tuple[list[tuple[str, str]], tuple[str, str, str] | None]:
    """(licences as (name, url), parent coordinate or None) of one POM file."""
    root = ET.parse(path).getroot()
    licenses = []
    lic_el = _child(root, "licenses")
    if lic_el is not None:
        for lic in lic_el:
            if _local(lic.tag) == "license":
                name, url = _text(lic, "name"), _text(lic, "url")
                if name or url:
                    licenses.append((name, url))
    parent = _child(root, "parent")
    coord = None
    if parent is not None:
        g, a, v = _text(parent, "groupId"), _text(parent, "artifactId"), _text(parent, "version")
        if g and a and v:
            coord = (g, a, v)
    return licenses, coord


class PomFinder:
    def __init__(self, cache: Path, search: list[Path]):
        self.cache = cache
        self.index: dict[str, list[Path]] = {}
        for d in search:
            for dirpath, _dirs, files in os.walk(d):
                for f in files:
                    if f.endswith(".pom"):
                        self.index.setdefault(f, []).append(Path(dirpath) / f)

    def find(self, g: str, a: str, v: str) -> Path | None:
        name = f"{a}-{v}.pom"
        base = self.cache / g / a / v
        if base.is_dir():
            for sub in sorted(base.iterdir()):
                p = sub / name
                if p.is_file():
                    return p
        for p in sorted(self.index.get(name, [])):
            # Maven layout: .../<group path>/<artifact>/<version>/<artifact>-<version>.pom
            if p.parent.name == v and p.parent.parent.name == a:
                return p
        return None


def declared_licenses(finder: PomFinder, g: str, a: str, v: str):
    """(licences, coordinate of the POM that declared them, status)."""
    coord = (g, a, v)
    seen = set()
    for _ in range(MAX_PARENTS + 1):
        if coord in seen:
            break
        seen.add(coord)
        path = finder.find(*coord)
        if path is None:
            return [], ":".join(coord), "no-pom" if coord == (g, a, v) else "no-parent-pom"
        licenses, parent = read_pom(path)
        if licenses:
            return licenses, ":".join(coord), None
        if parent is None:
            break
        coord = parent
    return [], ":".join(coord), "no-licence"


def family(name: str, url: str = "") -> str | None:
    s = f"{name} {url}".lower()
    if "bouncy" in s or "bouncycastle.org/licen" in s:
        return "bouncy-castle"
    if "apache" in s:
        return "apache"
    if re.search(r"\bmit\b", s) or "opensource.org/licenses/mit" in s:
        return "mit"
    if re.search(r"\bbsd\b", s) or "opensource.org/licenses/bsd" in s:
        return "bsd"
    return None


def report(tree: Path, cache: Path, search: list[Path]) -> tuple[list[list[str]], dict[str, int]]:
    finder = PomFinder(cache, search)
    rows, counts = [], {}
    for c in gn.parse_android_tree(tree.read_text(encoding="utf-8")):
        g, a, v = c.split(":")
        recorded = gn.maven_license(g)
        licenses, source, status = declared_licenses(finder, g, a, v)
        if status is None:
            fams = {family(n, u) for n, u in licenses}
            want = family(recorded)
            if None in fams:
                status = "unclassified"
            elif want in fams:
                status = "match"
            else:
                status = "differs"
        counts[status] = counts.get(status, 0) + 1
        shown = "; ".join(f"{n} <{u}>" if u else n for n, u in licenses) or "-"
        rows.append([c, status, recorded, shown, source if licenses or status == "no-parent-pom" else "-"])
    return rows, counts


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--tree", type=Path, default=ROOT / gn.ANDROID_TREE)
    ap.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    ap.add_argument("--search", type=Path, action="append", default=[])
    args = ap.parse_args(argv)
    try:
        rows, counts = report(args.tree, args.cache, args.search)
    except (gn.NoticeError, OSError, ET.ParseError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    print("POM_LICENSES_BEGIN")
    for r in rows:
        print("\t".join(x.replace("\t", " ") for x in r))
    print("POM_LICENSES_END")
    summary = ", ".join(f"{k} {counts[k]}" for k in sorted(counts))
    print(f"{len(rows)} libraries: {summary}")
    for r in rows:
        if r[1] != "match":
            print(f"  {r[1]}: {r[0]} (recorded: {r[2]}; POM: {r[3]})")
    return 0


if __name__ == "__main__":
    sys.exit(main())

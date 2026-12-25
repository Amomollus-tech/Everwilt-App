#!/usr/bin/env python3
"""Find where each native library (.so) of the APK comes from.

Standard library only, no network. Runs in CI after the release APK is built, in
the same job, while the Gradle cache, the CMake build folders and the NDK are on
the machine.

  python3 scripts/so_origins.py --libs FILE --out FILE [--tree FILE] [--cache DIR]
                                [--search DIR ...] [--build-root DIR ...]

--libs is a list written by scripts/apk_native_libs.py (lines "<abi>/<name>.so: ...").
For every (abi, .so) in it, three kinds of origin are looked for:

  maven <g:a:v>       the library's AAR in the Gradle cache (or a Maven layout under
                      --search) holds jni/<abi>/<name>.so. Every library of the Gradle
                      releaseRuntimeClasspath tree (--tree, default the committed one) is
                      read, with the same archive lookup as scripts/maven_licence_files.py.
  built <project>     a CMake build of a Gradle project under a --build-root wrote
                      <project>/build/intermediates/cxx/<variant>/<hash>/obj/<abi>/<name>.so;
                      <project> is the folder, relative to the current directory
                      (node_modules/expo-sqlite/android, android/app, ...). That folder
                      also holds the prebuilt libraries the build imports (libc++_shared,
                      fbjni, React Native's prefab libraries, OpenSSL's libcrypto), so
                      "built" says where a file was found, not that the project compiled it.
  ndk <revision>      the NDK that those CMake builds used (CMAKE_ANDROID_NDK or
                      ANDROID_NDK in each <project>/.cxx/**/CMakeCache.txt) has
                      toolchains/llvm/prebuilt/*/sysroot/usr/lib/<triple>/<name>.so;
                      <revision> is Pkg.Revision from its source.properties.

It writes one line per .so name, sorted,

  <name>.so [<abis>]: <origin> [<abis>]; <origin> [<abis>]

with the ABIs the APK ships it for and, for each origin, the ABIs it was found for.
A .so with no origin ends with ": (unknown)". Then the NDKs the builds used, one
"# ndk used: <revision> by <project>, <project>" line each.

Exit status: 0 written (unknown origins included: this step only reports), 2 a
file can't be read or an unrecorded Maven group is in the tree.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


mlf = _load("maven_licence_files")
gn = mlf.gn

HEADER = [
    "# Where each native library of the release APK comes from: an AAR in the Gradle runtime",
    "# classpath (maven), the CMake output folder of a Gradle project (built; it also holds the",
    "# libraries that build imports), or the NDK those builds used (ndk). Generated in CI by",
    "# scripts/so_origins.py; do not edit by hand.",
]
LIB_LINE = re.compile(r"^(?P<abi>[^/\s]+)/(?P<so>[^/\s:]+\.so): .+$")
CXX_OBJ = re.compile(r"^(?P<project>.+)/build/intermediates/cxx/[^/]+/[^/]+/obj/(?P<abi>[^/]+)/(?P<so>[^/]+\.so)$")
NDK_CACHE = re.compile(r"^(?:CMAKE_ANDROID_NDK|ANDROID_NDK):[A-Z]*=(?P<path>.+)$")
TRIPLES = {
    "arm64-v8a": "aarch64-linux-android",
    "armeabi-v7a": "arm-linux-androideabi",
    "x86": "i686-linux-android",
    "x86_64": "x86_64-linux-android",
}


class OriginError(Exception):
    pass


def parse_libs(text: str) -> dict[str, set[str]]:
    """.so name -> the ABIs the APK ships it for."""
    out: dict[str, set[str]] = {}
    for ln in text.splitlines():
        if not ln.strip() or ln.startswith("#"):
            continue
        m = LIB_LINE.match(ln)
        if not m:
            raise OriginError(f"unrecognised native-libs line {ln!r}")
        out.setdefault(m["so"], set()).add(m["abi"])
    if not out:
        raise OriginError("the native-libs list names no libraries")
    return out


def aar_native_libs(path: Path) -> set[tuple[str, str]]:
    """(abi, name) of every jni/<abi>/<name>.so entry of an AAR."""
    try:
        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
    except (OSError, zipfile.BadZipFile):
        return set()
    out = set()
    for n in names:
        m = re.fullmatch(r"jni/(?P<abi>[^/]+)/(?P<so>[^/]+\.so)", n)
        if m:
            out.add((m["abi"], m["so"]))
    return out


def maven_origins(tree: Path, cache: Path, search: list[Path]) -> dict[tuple[str, str], set[str]]:
    finder = mlf.ArchiveFinder(cache, search)
    out: dict[tuple[str, str], set[str]] = {}
    for c in gn.parse_android_tree(tree.read_text(encoding="utf-8")):
        g, a, v = c.split(":")
        gn.maven_license(g)  # an unrecorded group is an error, as in the notices
        path = finder.find(g, a, v)
        if path is None or path.suffix != ".aar":
            continue
        for key in aar_native_libs(path):
            out.setdefault(key, set()).add(f"maven {c}")
    return out


def _rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(Path.cwd().resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def built_origins(roots: list[Path]) -> tuple[dict[tuple[str, str], set[str]], list[Path]]:
    """(abi, name) -> "built <project>", and the CMakeCache.txt files of those projects."""
    out: dict[tuple[str, str], set[str]] = {}
    caches: list[Path] = []
    projects: set[str] = set()
    for root in roots:
        for dirpath, dirs, files in os.walk(root):
            dirs.sort()
            if "/build/intermediates/cxx/" not in dirpath.replace(os.sep, "/") + "/":
                continue
            for f in sorted(files):
                full = (Path(dirpath) / f).as_posix()
                m = CXX_OBJ.match(full)
                if m:
                    project = _rel(Path(m["project"]))
                    projects.add(m["project"])
                    out.setdefault((m["abi"], m["so"]), set()).add(f"built {project}")
    for p in sorted(projects):
        cxx = Path(p) / ".cxx"
        if cxx.is_dir():
            caches += sorted(cxx.rglob("CMakeCache.txt"))
    return out, caches


def ndks_used(cmake_caches: list[Path]) -> dict[Path, set[str]]:
    """NDK folder -> the projects whose CMake builds used it (<project>/.cxx/**/CMakeCache.txt)."""
    out: dict[Path, set[str]] = {}
    for cache in cmake_caches:
        try:
            text = cache.read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            raise OriginError(f"can't read {cache}: {e}") from e
        found = None
        for ln in text.splitlines():
            m = NDK_CACHE.match(ln.strip())
            if m and m["path"].strip():
                found = Path(m["path"].strip())
                if ln.startswith("CMAKE_ANDROID_NDK"):
                    break
        if found is not None:
            parts = cache.parts
            project = Path(*parts[:parts.index(".cxx")]) if ".cxx" in parts else cache.parent
            out.setdefault(found, set()).add(_rel(project))
    return out


def ndk_revision(ndk: Path) -> str:
    props = ndk / "source.properties"
    try:
        for ln in props.read_text(encoding="utf-8").splitlines():
            k, _, v = ln.partition("=")
            if k.strip() == "Pkg.Revision" and v.strip():
                return v.strip()
    except OSError:
        pass
    return f"unknown revision ({ndk.name})"


def ndk_origins(ndks: list[Path], wanted: dict[str, set[str]]) -> dict[tuple[str, str], set[str]]:
    out: dict[tuple[str, str], set[str]] = {}
    for ndk in ndks:
        rev = ndk_revision(ndk)
        for so, abis in wanted.items():
            for abi in abis:
                triple = TRIPLES.get(abi)
                if triple is None:
                    continue
                hits = sorted(ndk.glob(f"toolchains/llvm/prebuilt/*/sysroot/usr/lib/{triple}/{so}"))
                if hits:
                    out.setdefault((abi, so), set()).add(f"ndk {rev}")
    return out


def render(libs: dict[str, set[str]], origins: dict[tuple[str, str], set[str]],
           ndks: dict[Path, set[str]]) -> str:
    lines = list(HEADER)
    for so in sorted(libs):
        abis = sorted(libs[so])
        per: dict[str, set[str]] = {}
        for abi in abis:
            for o in origins.get((abi, so), set()):
                per.setdefault(o, set()).add(abi)
        head = f"{so} [{', '.join(abis)}]"
        if not per:
            lines.append(f"{head}: (unknown)")
        else:
            lines.append(f"{head}: " + "; ".join(f"{o} [{', '.join(sorted(per[o]))}]" for o in sorted(per)))
    for ndk in sorted(ndks, key=lambda p: ndk_revision(p)):
        lines.append(f"# ndk used: {ndk_revision(ndk)} by {', '.join(sorted(ndks[ndk]))}")
    return "\n".join(lines) + "\n"


def collect(libs_file: Path, tree: Path, cache: Path, search: list[Path], build_roots: list[Path]) -> str:
    libs = parse_libs(libs_file.read_text(encoding="utf-8"))
    origins: dict[tuple[str, str], set[str]] = {}

    def merge(found: dict[tuple[str, str], set[str]]) -> None:
        for k, v in found.items():
            origins.setdefault(k, set()).update(v)

    merge(maven_origins(tree, cache, search))
    built, caches = built_origins(build_roots)
    merge(built)
    ndks = ndks_used(caches)
    merge(ndk_origins(sorted(ndks), libs))
    return render(libs, origins, ndks)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--libs", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--tree", type=Path, default=ROOT / gn.ANDROID_TREE)
    ap.add_argument("--cache", type=Path, default=mlf.DEFAULT_CACHE)
    ap.add_argument("--search", type=Path, action="append", default=[])
    ap.add_argument("--build-root", type=Path, action="append", default=[])
    args = ap.parse_args(argv)
    try:
        text = collect(args.libs, args.tree, args.cache, args.search, args.build_root)
    except (OriginError, gn.NoticeError, OSError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    args.out.write_text(text, encoding="utf-8")
    unknown = sum(1 for ln in text.splitlines() if ln.endswith(": (unknown)"))
    print(f"Wrote {args.out} ({unknown} without a known origin)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

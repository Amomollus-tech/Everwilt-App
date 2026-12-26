#!/usr/bin/env python3
"""Collect the licence files of third-party code in the APK's native libraries, and of the
native components (Bouncy Castle, OpenSSL) whose libraries ship none.

Standard library only. `--fetch` needs the network, so it runs in CI only.

  python3 scripts/static_licences.py [--toml FILE] [--markers FILE] [--node-modules DIR]
        check SOURCES against the build: each version against React Native's
        gradle/libs.versions.toml (when given), the Gradle tree committed in
        docs/notices/android-runtime-classpath.txt, the APK's markers file
        (scripts/so_markers.py output, when given) and the installed npm packages
        (`installed`, when DIR is given). A mismatch is an error.
  python3 scripts/static_licences.py ... --fetch --out FILE
        also download every listed licence file at the recorded tag from
        raw.githubusercontent.com (or, for a component with an `archive`, from that
        release archive, used only when its SHA-256 matches the recorded one) and
        write them to FILE, one entry per file:

          ===== <component> <version>: <repo>@<tag>/<path>
          <text>

        Each URL is fetched once (entries at the same commit share it), and a
        download that fails with HTTP 429 or 5xx, or without an HTTP answer, is
        tried twice more after 5 and 20 seconds; a 4xx answer is not retried.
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
import hashlib
import io
import json
import re
import tarfile
import sys
import time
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
#   archive: for code not on GitHub, the release archive the vendoring build downloads ("urls",
#            tried in order) and its "sha256"; "files" are then paths inside that .tar.gz, and
#            "repo"/"tag" only name the entry ("<repo>@<tag>/<path>")
#   installed: files under node_modules (checked with --node-modules) that tie the tag to the
#            installed packages: {"file": path, "json": {field: value}} for a package.json, or
#            {"file": path, "text": value} for a file holding one value. The tag must occur in one
#            of the recorded values, so the commit fetched is the one the installed package names.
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
    # Fresco 3.6.0's gradle.properties sets GIFLIB_VERSION=5.2.1 and its build.gradle downloads
    # this archive from SourceForge into animated-gif's third-party/giflib (CI run 51723469656).
    # The SHA-256 is the one G59 cites for giflib-5.2.1.tar.gz; the download must match it.
    {"component": "giflib", "version": "5.2.1", "pinned_by": "com.facebook.fresco:fresco:3.6.0",
     "repo": "sourceforge/giflib", "tag": "giflib-5.2.1.tar.gz",
     "archive": {"urls": ["https://sourceforge.net/projects/giflib/files/giflib-5.2.1.tar.gz/download",
                          "https://downloads.sourceforge.net/project/giflib/giflib-5.2.1.tar.gz"],
                 "sha256": "31da5562f44c5f15d63340a09a4fd62b48c45620cd302f77a6d9acf0077879bd"},
     "files": ["giflib-5.2.1/COPYING"]},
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
    # Bouncy Castle (everwilt-argon2's bcprov-jdk15to18), licence file at the release tag (G68).
    {"component": "Bouncy Castle", "version": "1.79", "maven": "org.bouncycastle:bcprov-jdk15to18",
     "repo": "bcgit/bc-java", "tag": "r1rv79", "files": ["LICENSE.md"]},
    # OpenSSL's libcrypto.so, prebuilt from io.github.ronickg:openssl:3.3.2-1, which expo-sqlite
    # takes as compileOnly, so it is not in the Gradle tree (G68). Its version is checked in
    # generate_notices.py instead: the SO_COMPONENTS row must name it in expo-sqlite's build.gradle
    # line (checked in CI) and match this text's version.
    {"component": "OpenSSL", "version": "3.3.2",
     "repo": "openssl/openssl", "tag": "openssl-3.3.2", "files": ["LICENSE.txt"]},
    # AndroidX Media3 (everwilt-seed's media3-exoplayer), licence file at the matching tag (G70).
    {"component": "AndroidX Media3", "version": "1.4.1", "maven": "androidx.media3:media3-exoplayer",
     "repo": "androidx/media", "tag": "1.4.1", "files": ["LICENSE"]},
    # hermes-android 0.81.5 is built from the Hermes commit the installed React Native 0.81.5 names
    # in sdks/.hermesversion (CI run 51970249462: "hermes-2025-07-07-RNv0.81.0-e0fc6714..."). The
    # commit is fetched rather than the tag of that name, which the run did not probe.
    {"component": "Hermes", "version": "0.81.5", "maven": "com.facebook.react:hermes-android",
     "repo": "facebook/hermes", "tag": "e0fc67142ec0763c6b6153ca2bf96df815539782", "files": ["LICENSE"],
     "installed": [{"file": "react-native/package.json", "json": {"version": "0.81.5"}},
                   {"file": "react-native/sdks/.hermesversion",
                    "text": "hermes-2025-07-07-RNv0.81.0-e0fc67142ec0763c6b6153ca2bf96df815539782"}]},
    # The Expo modules' npm packages ship no licence file; each names its expo/expo commit
    # (package.json gitHead), whose root has LICENSE (CI run 51970249462).
    *[{"component": f"Expo {pkg}", "version": version, "maven": maven,
       "repo": "expo/expo", "tag": head, "files": ["LICENSE"],
       "installed": [{"file": f"{folder}/package.json",
                      "json": {"name": pkg, "version": version, "gitHead": head}}]}
      for pkg, folder, maven, version, head in [
          ("expo-asset", "expo/node_modules/expo-asset", "expo.modules.asset:expo.modules.asset",
           "12.0.14", "12d6ea8d413e5bc80e8808cca52f47b146d44a90"),
          ("expo-crypto", "expo-crypto", "host.exp.exponent:expo.modules.crypto",
           "15.0.9", "dd4e87727c4ef32ac5d8a7b5a42fd80da254140f"),
          ("expo-document-picker", "expo-document-picker", "host.exp.exponent:expo.modules.documentpicker",
           "14.0.8", "172a69f5f70c1d0e043e1532f924de97210cabc3"),
          ("expo-file-system", "expo-file-system", "host.exp.exponent:expo.modules.filesystem",
           "19.0.24", "5b42e3d21e0ac5e086752361ca8a5cb4de53bec1"),
          ("expo-font", "expo-font", "host.exp.exponent:expo.modules.font",
           "14.0.12", "45c60e10956764bbac6c62454890eeb25c74bbd6"),
          ("expo-keep-awake", "expo/node_modules/expo-keep-awake", "host.exp.exponent:expo.modules.keepawake",
           "15.0.8", "172a69f5f70c1d0e043e1532f924de97210cabc3"),
          ("expo-screen-capture", "expo-screen-capture", "host.exp.exponent:expo.modules.screencapture",
           "8.0.10", "5b42e3d21e0ac5e086752361ca8a5cb4de53bec1"),
          ("expo-secure-store", "expo-secure-store", "host.exp.exponent:expo.modules.securestore",
           "15.0.8", "172a69f5f70c1d0e043e1532f924de97210cabc3"),
      ]],
    # Pending libraries whose licence files exist at the tags CI run 51970249462 confirmed (G80).
    {"component": "Yoga", "version": "1.19.0", "maven": "com.facebook.yoga:proguard-annotations",
     "repo": "facebook/yoga", "tag": "v1.19.0", "files": ["LICENSE"]},
    {"component": "Infer", "version": "0.18.0", "maven": "com.facebook.infer.annotation:infer-annotation",
     "repo": "facebook/infer", "tag": "infer-annotation-0.18.0", "files": ["LICENSE"]},
    {"component": "Bolts-Android", "version": "1.4.0", "maven": "com.parse.bolts:bolts-tasks",
     "repo": "BoltsFramework/Bolts-Android", "tag": "1.4.0", "files": ["LICENSE", "PATENTS"]},
]
SAFE = re.compile(r"^[A-Za-z0-9._/-]+$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
MAX_ARCHIVE = 32 * 1024 * 1024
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


def installed_problems(s: dict, node_modules: Path | None) -> list[str]:
    """How a source's `installed` entries disagree with themselves or (when given) with node_modules."""
    problems = []
    entries = s.get("installed", [])
    values = [v for e in entries for v in ([e["text"]] if "text" in e else e.get("json", {}).values())]
    if entries and not any(s["tag"] in v for v in values):
        problems.append(f"{s['component']}: tag {s['tag']!r} is in none of its installed values")
    for e in entries:
        f = e["file"]
        if not SAFE.match(f) or ".." in f or ("text" in e) == ("json" in e):
            problems.append(f"{s['component']}: bad installed entry {f!r}")
            continue
        if node_modules is None:
            continue
        try:
            data = (node_modules / f).read_text(encoding="utf-8")
        except OSError:
            problems.append(f"{s['component']}: {f} is not installed")
            continue
        if "text" in e:
            if data.strip() != e["text"]:
                problems.append(f"{s['component']}: {f} is {data.strip()!r}, SOURCES has {e['text']!r}")
            continue
        try:
            got = json.loads(data)
        except ValueError:
            problems.append(f"{s['component']}: {f} is not JSON")
            continue
        for key, want in e["json"].items():
            have = got.get(key) if isinstance(got, dict) else None
            if have != want:
                problems.append(f"{s['component']}: {f} {key} is {have!r}, SOURCES has {want!r}")
    return problems


def check_sources(toml: dict[str, str] | None, tree: dict[str, set[str]],
                  markers: set[str] | None, node_modules: Path | None = None) -> list[str]:
    """Every way SOURCES disagrees with the build; empty when it matches."""
    problems = []
    for s in SOURCES:
        problems += installed_problems(s, node_modules)
        for key in ("repo", "tag", *s["files"]):
            value = s.get(key, key)
            if not SAFE.match(value) or ".." in value:
                problems.append(f"{s['component']}: unsafe path part {value!r}")
        if "archive" in s:
            a = s["archive"]
            if not HEX64.match(a.get("sha256", "")):
                problems.append(f"{s['component']}: archive sha256 is not 64 lowercase hex digits")
            if not a.get("urls") or not all(u.startswith("https://") for u in a["urls"]):
                problems.append(f"{s['component']}: archive urls must be https")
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
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read(MAX_ARCHIVE + 1)


RETRY_DELAYS = (5, 20)  # seconds before the second and the third try of a transient failure
FETCH_ERRORS = (urllib.error.URLError, OSError, TimeoutError)


def transient(e: Exception) -> bool:
    """A failure worth retrying: HTTP 429 or 5xx, or no HTTP answer at all (HTTPError is a URLError)."""
    if isinstance(e, urllib.error.HTTPError):
        return e.code == 429 or e.code >= 500
    return isinstance(e, FETCH_ERRORS)


def retrying(fetch: Fetcher, sleep: Callable[[float], None] = time.sleep,
             delays: tuple[float, ...] | None = None) -> Fetcher:
    """`fetch`, tried again after each of `delays` (RETRY_DELAYS) while it fails transiently."""
    def get(url: str) -> bytes:
        for delay in (*(RETRY_DELAYS if delays is None else delays), None):
            try:
                return fetch(url)
            except FETCH_ERRORS as e:
                if delay is None or not transient(e):
                    raise
                sleep(delay)
        raise AssertionError("unreachable")
    return get


def once_per_url(fetch: Fetcher) -> Fetcher:
    """`fetch`, remembering each URL's bytes or failure, so entries naming the same file agree."""
    seen: dict[str, bytes | Exception] = {}

    def get(url: str) -> bytes:
        if url not in seen:
            try:
                seen[url] = fetch(url)
            except FETCH_ERRORS as e:
                seen[url] = e
        got = seen[url]
        if isinstance(got, Exception):
            raise got
        return got
    return get


def fetch_error(e: Exception) -> str:
    if isinstance(e, urllib.error.HTTPError):
        return f"HTTP {e.code}"
    return type(e).__name__


def fetch_archive(archive: dict, fetch: Fetcher) -> tuple[bytes | None, str]:
    """The archive's bytes from the first url whose download has the recorded SHA-256, or None
    and why not. A download with another hash (a mirror's HTML page, a changed release) is not used."""
    reasons = []
    for url in archive["urls"]:
        try:
            data = fetch(url)
        except (urllib.error.URLError, OSError, TimeoutError) as e:
            reasons.append(fetch_error(e))
            continue
        if len(data) > MAX_ARCHIVE:
            reasons.append("archive too large")
            continue
        got = hashlib.sha256(data).hexdigest()
        if got == archive["sha256"]:
            return data, ""
        reasons.append(f"SHA-256 {got[:12]}... does not match")
    return None, "; ".join(reasons) or "no url"


def archive_member(data: bytes, path: str) -> bytes:
    """A regular file at exactly `path` in a .tar.gz; KeyError when absent or not a regular file."""
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        member = tf.getmember(path)
        if not member.isfile():
            raise KeyError(path)
        f = tf.extractfile(member)
        if f is None:
            raise KeyError(path)
        return f.read()


def collect(fetch: Fetcher, sources: list[dict] | None = None) -> tuple[str, int]:
    """The texts file and how many files could not be fetched."""
    lines, missing = list(HEADER), 0
    fetch = once_per_url(fetch)
    for s in SOURCES if sources is None else sources:
        data, why = (fetch_archive(s["archive"], fetch) if "archive" in s else (None, ""))
        for path in s["files"]:
            try:
                if "archive" not in s:
                    text = normalise(fetch(url_of(s["repo"], s["tag"], path)))
                elif data is None:
                    text, missing = f"(not fetched: {why})", missing + 1
                else:
                    text = normalise(archive_member(data, path))
            except KeyError:
                text, missing = "(not fetched: not in the archive)", missing + 1
            except (tarfile.TarError, EOFError, ValueError):
                text, missing = "(not fetched: not a readable .tar.gz)", missing + 1
            except (urllib.error.URLError, OSError, TimeoutError) as e:
                text, missing = f"(not fetched: {fetch_error(e)})", missing + 1
            lines.append(f"===== {s['component']} {s['version']}: {s['repo']}@{s['tag']}/{path}")
            lines.append(text)
    return "\n".join(lines) + "\n", missing


def main(argv: list[str] | None = None, fetch: Fetcher = http_fetch) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--toml", type=Path)
    ap.add_argument("--markers", type=Path)
    ap.add_argument("--tree", type=Path, default=TREE)
    ap.add_argument("--node-modules", type=Path)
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
    if args.node_modules is not None and not args.node_modules.is_dir():
        print(f"error: {args.node_modules} is not a folder", file=sys.stderr)
        return 2
    problems = check_sources(toml, tree, markers, args.node_modules)
    for p in problems:
        print(f"error: {p}", file=sys.stderr)
    if problems:
        return 1
    print(f"SOURCES match the build ({len(SOURCES)} components"
          f"{'' if toml is not None else '; libs.versions.toml not checked'}"
          f"{'' if markers is not None else '; markers not checked'}"
          f"{'' if args.node_modules is not None else '; installed packages not checked'})")
    if args.fetch:
        text, missing = collect(retrying(fetch))
        args.out.write_text(text, encoding="utf-8")
        total = sum(len(s["files"]) for s in SOURCES)
        print(f"Wrote {args.out} ({total - missing} of {total} licence files fetched)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

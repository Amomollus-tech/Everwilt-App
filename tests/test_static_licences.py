"""Tests for scripts/static_licences.py (standard library only, no network)."""

import contextlib
import hashlib
import importlib.util
import io
import json
import tarfile
import tempfile
import unittest
from unittest import mock
import urllib.error
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("static_licences", REPO / "scripts" / "static_licences.py")
sl = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sl)

TOML = """[versions]
agp = "8.8.2"
boost="1_83_0"
doubleconversion="1.1.6"
fastFloat="8.0.0"
fmt="11.0.2"
folly="2024.11.18.00"
glog="0.3.5"
gflags="2.2.0"
[libraries]
folly = "not-a-version"
"""
TREE = """releaseRuntimeClasspath - Resolved configuration for runtime for variant: release
+--- com.facebook.fresco:fresco:3.6.0
|    \\--- com.facebook.fresco:fbcore:3.6.0
+--- org.bouncycastle:bcprov-jdk15to18:1.79
+--- androidx.media3:media3-exoplayer:1.4.1
+--- expo.modules.asset:expo.modules.asset:12.0.14
+--- host.exp.exponent:expo.modules.crypto:15.0.9
+--- host.exp.exponent:expo.modules.documentpicker:14.0.8
+--- host.exp.exponent:expo.modules.filesystem:19.0.24
+--- host.exp.exponent:expo.modules.font:14.0.12
+--- host.exp.exponent:expo.modules.keepawake:15.0.8
+--- host.exp.exponent:expo.modules.screencapture:8.0.10
+--- host.exp.exponent:expo.modules.securestore:15.0.8
+--- com.facebook.react:hermes-android -> 0.81.5
+--- com.facebook.yoga:proguard-annotations:1.19.0
+--- com.facebook.infer.annotation:infer-annotation:0.18.0
+--- com.parse.bolts:bolts-tasks:1.4.0
\\--- com.example:other:1.0
"""
MARKERS = """# header
arm64-v8a/liba.so: (none)
arm64-v8a/libnative-imagetranscoder.so: libjpeg-turbo 2.1.5.1
x86_64/libjsi.so: folly; glog
"""


def tree():
    return sl.tree_versions(TREE)


class Versions(unittest.TestCase):
    def test_toml_reads_versions_table_only(self):
        v = sl.parse_toml_versions(TOML)
        self.assertEqual(v["folly"], "2024.11.18.00")
        self.assertEqual(v["boost"], "1_83_0")
        self.assertEqual(v["agp"], "8.8.2")

    def test_markers_labels(self):
        self.assertEqual(sl.marker_labels(MARKERS), {"libjpeg-turbo 2.1.5.1", "folly", "glog"})

    def test_sources_match(self):
        self.assertEqual(sl.check_sources(sl.parse_toml_versions(TOML), tree(), sl.marker_labels(MARKERS)), [])

    def test_bouncy_castle_and_openssl_sources(self):
        # Bouncy Castle is checked against the Gradle tree; OpenSSL is recorded but not in the tree.
        names = {s["component"] for s in sl.SOURCES}
        self.assertIn("Bouncy Castle", names)
        self.assertIn("OpenSSL", names)
        bc = next(s for s in sl.SOURCES if s["component"] == "Bouncy Castle")
        self.assertEqual(bc["version"], "1.79")
        self.assertEqual(bc["maven"], "org.bouncycastle:bcprov-jdk15to18")
        self.assertEqual(bc["tag"], "r1rv79")
        ossl = next(s for s in sl.SOURCES if s["component"] == "OpenSSL")
        self.assertEqual(ossl["version"], "3.3.2")
        self.assertEqual(ossl["tag"], "openssl-3.3.2")
        self.assertNotIn("maven", ossl)  # not in the runtime tree
        # the phrases are checked where the texts are used (generate_notices.py), not here
        self.assertNotIn("text_marker", bc)
        self.assertNotIn("text_marker", ossl)

    def test_bouncy_castle_version_change_is_reported(self):
        changed = sl.tree_versions(TREE.replace("bcprov-jdk15to18:1.79", "bcprov-jdk15to18:1.80"))
        problems = sl.check_sources(sl.parse_toml_versions(TOML), changed, sl.marker_labels(MARKERS))
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("org.bouncycastle:bcprov-jdk15to18", problems[0])

    def test_media3_version_change_is_reported(self):
        changed = sl.tree_versions(TREE.replace("media3-exoplayer:1.4.1", "media3-exoplayer:1.5.0"))
        problems = sl.check_sources(sl.parse_toml_versions(TOML), changed, sl.marker_labels(MARKERS))
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("androidx.media3:media3-exoplayer", problems[0])

    def test_toml_version_change_is_reported(self):
        problems = sl.check_sources(sl.parse_toml_versions(TOML.replace('fmt="11.0.2"', 'fmt="11.1.0"')),
                                    tree(), None)
        self.assertEqual(len(problems), 1)
        self.assertIn("fmt", problems[0])

    def test_toml_key_missing_is_reported(self):
        problems = sl.check_sources(sl.parse_toml_versions(TOML.replace('glog="0.3.5"\n', "")), tree(), None)
        self.assertTrue(any("glog" in p and "None" in p for p in problems), problems)

    def test_maven_version_change_or_absence_is_reported(self):
        moved = sl.tree_versions(TREE.replace("fresco:fresco:3.6.0", "fresco:fresco:3.7.0"))
        self.assertTrue(any("Fresco" in p for p in sl.check_sources(None, moved, None)))
        gone = sl.tree_versions(TREE.replace("+--- com.facebook.fresco:fresco:3.6.0", "+--- com.x:y:1"))
        self.assertTrue(any("Fresco" in p and "nothing" in p for p in sl.check_sources(None, gone, None)))

    def test_pinned_versions_move_with_their_library(self):
        moved = sl.tree_versions(TREE.replace("fresco:fresco:3.6.0", "fresco:fresco:3.7.0"))
        problems = sl.check_sources(None, moved, None)
        self.assertTrue(any(p.startswith("libwebp: recorded as pinned by") for p in problems), problems)
        self.assertTrue(any(p.startswith("libpng: recorded as pinned by") for p in problems), problems)
        self.assertTrue(any(p.startswith("giflib: recorded as pinned by") for p in problems), problems)

    def test_marker_must_carry_the_version(self):
        other = sl.marker_labels(MARKERS.replace("2.1.5.1", "3.0.1"))
        problems = sl.check_sources(None, tree(), other)
        self.assertEqual(len(problems), 1)
        self.assertIn("libjpeg-turbo", problems[0])

    def test_unchecked_sources_are_skipped_not_failed(self):
        self.assertEqual(sl.check_sources(None, tree(), None), [])

    def test_recorded_paths_are_safe(self):
        for s in sl.SOURCES:
            for part in (s["repo"], s["tag"], *s["files"]):
                self.assertRegex(part, sl.SAFE)
                self.assertNotIn("..", part)


def targz(members: dict[str, bytes], links: dict[str, str] | None = None) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for name, data in members.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))
        for name, target in (links or {}).items():
            info = tarfile.TarInfo(name)
            info.type = tarfile.SYMTYPE
            info.linkname = target
            tf.addfile(info)
    return buf.getvalue()


def archive_source(data: bytes, urls=("https://a.example/x.tar.gz", "https://b.example/x.tar.gz"),
                   files=("pkg-1.0/COPYING",)) -> dict:
    return {"component": "pkg", "version": "1.0", "repo": "site/pkg", "tag": "pkg-1.0.tar.gz",
            "archive": {"urls": list(urls), "sha256": hashlib.sha256(data).hexdigest()},
            "files": list(files)}


class Archive(unittest.TestCase):
    def test_member_read_from_matching_archive(self):
        data = targz({"pkg-1.0/COPYING": b"Permission\r\nline\r\n", "pkg-1.0/README": b"r"})
        seen = []
        text, missing = sl.collect(lambda u: seen.append(u) or data, [archive_source(data)])
        self.assertEqual(missing, 0)
        self.assertEqual(seen, ["https://a.example/x.tar.gz"])
        self.assertIn("===== pkg 1.0: site/pkg@pkg-1.0.tar.gz/pkg-1.0/COPYING\nPermission\nline\n", text)

    def test_wrong_hash_is_not_used_and_next_url_tried(self):
        data = targz({"pkg-1.0/COPYING": b"good"})
        html = b"<html>mirror page</html>"
        seen = []

        def fake(url):
            seen.append(url)
            return html if url.startswith("https://a.") else data

        text, missing = sl.collect(fake, [archive_source(data)])
        self.assertEqual((missing, len(seen)), (0, 2))
        self.assertIn("pkg-1.0/COPYING\ngood\n", text)
        text, missing = sl.collect(lambda u: html, [archive_source(data)])
        self.assertEqual(missing, 1)
        self.assertIn("(not fetched: SHA-256 ", text)
        self.assertNotIn("mirror page", text)

    def test_failed_downloads_are_reported(self):
        data = targz({"pkg-1.0/COPYING": b"x"})

        def fake(url):
            raise urllib.error.HTTPError(url, 503, "busy", {}, None)

        text, missing = sl.collect(fake, [archive_source(data)])
        self.assertEqual(missing, 1)
        self.assertIn("(not fetched: HTTP 503; HTTP 503)", text)

    def test_absent_or_non_regular_member_is_not_fetched(self):
        data = targz({"pkg-1.0/README": b"x"}, links={"pkg-1.0/COPYING": "README"})
        src = archive_source(data, files=("pkg-1.0/COPYING", "pkg-1.0/LICENSE", "pkg-1.0/README"))
        text, missing = sl.collect(lambda u: data, [src])
        self.assertEqual(missing, 2)
        self.assertIn("pkg-1.0/COPYING\n(not fetched: not in the archive)\n", text)
        self.assertIn("pkg-1.0/LICENSE\n(not fetched: not in the archive)\n", text)
        self.assertIn("pkg-1.0/README\nx\n", text)

    def test_matching_hash_but_not_a_targz(self):
        data = b"plain bytes"
        text, missing = sl.collect(lambda u: data, [archive_source(data)])
        self.assertEqual(missing, 1)
        self.assertIn("(not fetched: not a readable .tar.gz)", text)

    def test_oversized_download_is_not_used(self):
        data = targz({"pkg-1.0/COPYING": b"x"})
        old = sl.MAX_ARCHIVE
        sl.MAX_ARCHIVE = len(data) - 1
        try:
            text, missing = sl.collect(lambda u: data, [archive_source(data)])
        finally:
            sl.MAX_ARCHIVE = old
        self.assertEqual(missing, 1)
        self.assertIn("archive too large", text)

    def test_recorded_archives_are_checked(self):
        for s in sl.SOURCES:
            if "archive" in s:
                self.assertRegex(s["archive"]["sha256"], sl.HEX64)
                self.assertTrue(all(u.startswith("https://") for u in s["archive"]["urls"]))
        bad = dict(sl.SOURCES[0], archive={"urls": ["http://x"], "sha256": "ABC"})
        old = sl.SOURCES
        sl.SOURCES = [bad]
        try:
            problems = sl.check_sources(None, tree(), None)
        finally:
            sl.SOURCES = old
        self.assertEqual(len(problems), 2, problems)


class Fetch(unittest.TestCase):
    def test_collect_entries_normalised_and_failures_listed(self):
        seen = []

        def fake(url):
            seen.append(url)
            if url.endswith("/LICENSE-BOOST"):
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
            if url.endswith("/COPYING.txt"):
                raise urllib.error.URLError("offline")
            return b"\r\n\r\nLicence text\r\nline two\r\n\r\n"

        text, missing = sl.collect(fake)
        # giflib's archive download doesn't match its SHA-256, so its one file is not fetched too.
        self.assertEqual(missing, 3)
        # Each URL once: three Expo modules share one expo/expo commit, two share another.
        urls = {sl.url_of(s["repo"], s["tag"], f) for s in sl.SOURCES if "archive" not in s for f in s["files"]}
        self.assertEqual(sorted(seen), sorted(urls | {u for s in sl.SOURCES if "archive" in s
                                                      for u in s["archive"]["urls"]}))
        self.assertLess(len(urls), sum(len(s["files"]) for s in sl.SOURCES if "archive" not in s))
        self.assertIn("===== giflib 5.2.1: sourceforge/giflib@giflib-5.2.1.tar.gz/giflib-5.2.1/COPYING\n"
                      "(not fetched: SHA-256 ", text)
        self.assertIn("https://raw.githubusercontent.com/facebook/folly/v2024.11.18.00/LICENSE", seen)
        self.assertIn("===== fast_float 8.0.0: fastfloat/fast_float@v8.0.0/LICENSE-BOOST\n"
                      "(not fetched: HTTP 404)\n", text)
        self.assertIn("===== gflags 2.2.0: gflags/gflags@v2.2.0/COPYING.txt\n(not fetched: URLError)\n", text)
        self.assertIn("===== fmt 11.0.2: fmtlib/fmt@11.0.2/LICENSE\nLicence text\nline two\n", text)
        self.assertNotIn("\r", text)

    def test_same_url_fetched_once_and_entries_agree(self):
        calls = []

        def flaky(url):
            calls.append(url)
            if len(calls) == 1:
                raise urllib.error.HTTPError(url, 503, "Unavailable", {}, None)
            return b"MIT"

        src = [{"component": f"Expo {n}", "version": v, "repo": "expo/expo", "tag": "a" * 40, "files": ["LICENSE"]}
               for n, v in (("x", "1.0.0"), ("y", "2.0.0"))]
        text, missing = sl.collect(flaky, src)
        self.assertEqual(calls, [sl.url_of("expo/expo", "a" * 40, "LICENSE")])
        self.assertEqual(missing, 2)
        self.assertEqual(text.count("(not fetched: HTTP 503)"), 2)

    def test_transient_failures_retried_others_not(self):
        def run(errors):
            calls, slept = [], []

            def fake(url):
                calls.append(url)
                if errors:
                    raise errors.pop(0)
                return b"ok"
            try:
                got = sl.retrying(fake, sleep=slept.append)("u")
            except OSError as e:
                got = e
            return got, len(calls), slept

        http = lambda code: urllib.error.HTTPError("u", code, "x", {}, None)
        self.assertEqual(run([http(503), http(502)]), (b"ok", 3, [5, 20]))
        self.assertEqual(run([http(429)]), (b"ok", 2, [5]))
        self.assertEqual(run([urllib.error.URLError("reset"), TimeoutError()]), (b"ok", 3, [5, 20]))
        got, n, slept = run([http(503), http(503), http(503)])
        self.assertEqual((got.code, n, slept), (503, 3, [5, 20]))
        got, n, slept = run([http(404)])
        self.assertEqual((got.code, n, slept), (404, 1, []))

    def test_main_retries_when_fetching(self):
        calls = []

        def flaky(url):
            calls.append(url)
            if calls.count(url) == 1 and url.endswith("/fmtlib/fmt/11.0.2/LICENSE"):
                raise urllib.error.HTTPError(url, 503, "Unavailable", {}, None)
            return b"text"
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(sl, "RETRY_DELAYS", (0, 0)):
            tr, out = Path(tmp) / "tree.txt", Path(tmp) / "o.txt"
            tr.write_text(TREE)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(sl.main(["--tree", str(tr), "--fetch", "--out", str(out)], fetch=flaky), 0)
            self.assertIn("===== fmt 11.0.2: fmtlib/fmt@11.0.2/LICENSE\ntext\n", out.read_text())

    def test_main_checks_before_fetching(self):
        calls = []
        with tempfile.TemporaryDirectory() as tmp:
            toml = Path(tmp) / "v.toml"
            toml.write_text(TOML.replace('folly="2024.11.18.00"', 'folly="2025.01.01.00"'))
            tr = Path(tmp) / "tree.txt"
            tr.write_text(TREE)
            out = Path(tmp) / "o.txt"
            with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
                code = sl.main(["--toml", str(toml), "--tree", str(tr), "--fetch", "--out", str(out)],
                               fetch=lambda u: calls.append(u) or b"x")
            self.assertEqual(code, 1)
            self.assertEqual(calls, [])
            self.assertFalse(out.exists())

    def test_main_fetch_writes_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            toml, tr, mk, out = (Path(tmp) / n for n in ("v.toml", "tree.txt", "m.txt", "o.txt"))
            toml.write_text(TOML)
            tr.write_text(TREE)
            mk.write_text(MARKERS)
            with contextlib.redirect_stdout(io.StringIO()):
                code = sl.main(["--toml", str(toml), "--tree", str(tr), "--markers", str(mk),
                                "--fetch", "--out", str(out)], fetch=lambda u: b"text")
            self.assertEqual(code, 0)
            self.assertTrue(out.read_text().startswith("# Licence files"))

    def test_fetch_and_out_go_together(self):
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(sl.main(["--fetch"]), 2)
            self.assertEqual(sl.main(["--out", "x.txt"]), 2)


def stub_node_modules(root: Path, sources=None) -> Path:
    """A node_modules folder holding exactly what SOURCES' `installed` entries record."""
    for src in sl.SOURCES if sources is None else sources:
        for e in src.get("installed", []):
            f = root / e["file"]
            f.parent.mkdir(parents=True, exist_ok=True)
            if "text" in e:
                f.write_text(e["text"] + "\n")
            else:
                f.write_text(json.dumps({"license": "MIT", **e["json"]}))
    return root


class Installed(unittest.TestCase):
    def src(self, name):
        return next(s for s in sl.SOURCES if s["component"] == name)

    def test_hermes_and_expo_sources(self):
        h = self.src("Hermes")
        self.assertEqual((h["maven"], h["version"], h["repo"]), ("com.facebook.react:hermes-android", "0.81.5", "facebook/hermes"))
        self.assertTrue(any(e.get("text", "").endswith("-" + h["tag"]) for e in h["installed"]))
        expo = [s for s in sl.SOURCES if s["component"].startswith("Expo ")]
        self.assertEqual(len(expo), 8)
        for s in expo:
            self.assertEqual((s["repo"], s["files"]), ("expo/expo", ["LICENSE"]))
            (e,) = s["installed"]
            self.assertEqual(e["json"]["gitHead"], s["tag"])
            self.assertEqual(e["json"]["version"], s["version"])
            self.assertEqual("Expo " + e["json"]["name"], s["component"])

    def test_installed_tree_matches(self):
        with tempfile.TemporaryDirectory() as tmp:
            nm = stub_node_modules(Path(tmp))
            self.assertEqual(sl.check_sources(sl.parse_toml_versions(TOML), tree(), sl.marker_labels(MARKERS), nm), [])

    def test_hermes_version_file_change_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            nm = stub_node_modules(Path(tmp))
            (nm / "react-native/sdks/.hermesversion").write_text("hermes-2025-09-01-RNv0.82.0-abc\n")
            problems = sl.check_sources(None, tree(), None, nm)
            self.assertEqual(len(problems), 1, problems)
            self.assertIn("Hermes: react-native/sdks/.hermesversion", problems[0])

    def test_react_native_version_change_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            nm = stub_node_modules(Path(tmp))
            (nm / "react-native/package.json").write_text('{"version": "0.82.0"}')
            problems = sl.check_sources(None, tree(), None, nm)
            self.assertEqual(len(problems), 1, problems)
            self.assertIn("react-native/package.json version is '0.82.0'", problems[0])

    def test_expo_commit_change_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            nm = stub_node_modules(Path(tmp))
            f = nm / "expo/node_modules/expo-keep-awake/package.json"
            f.write_text(f.read_text().replace("172a69f5", "00000000"))
            problems = sl.check_sources(None, tree(), None, nm)
            self.assertEqual(len(problems), 1, problems)
            self.assertIn("Expo expo-keep-awake", problems[0])
            self.assertIn("gitHead", problems[0])

    def test_missing_or_unreadable_package_is_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            nm = stub_node_modules(Path(tmp))
            (nm / "expo-font/package.json").unlink()
            (nm / "expo-crypto/package.json").write_text("not json")
            problems = sl.check_sources(None, tree(), None, nm)
            self.assertIn("Expo expo-font: expo-font/package.json is not installed", problems)
            self.assertIn("Expo expo-crypto: expo-crypto/package.json is not JSON", problems)
            self.assertEqual(len(problems), 2, problems)

    def test_expo_and_hermes_maven_versions_are_checked(self):
        changed = sl.tree_versions(TREE.replace("expo.modules.font:14.0.12", "expo.modules.font:14.0.13")
                                   .replace("hermes-android -> 0.81.5", "hermes-android -> 0.81.6"))
        problems = sl.check_sources(None, changed, None)
        self.assertEqual(len(problems), 2, problems)
        self.assertTrue(any("host.exp.exponent:expo.modules.font" in p for p in problems))
        self.assertTrue(any("com.facebook.react:hermes-android" in p for p in problems))

    def test_yoga_infer_bolts_maven_versions_are_checked(self):
        cases = {"Yoga": ("proguard-annotations:1.19.0", "proguard-annotations:1.20.0", "com.facebook.yoga:proguard-annotations"),
                 "Infer": ("infer-annotation:0.18.0", "infer-annotation:0.19.0", "com.facebook.infer.annotation:infer-annotation"),
                 "Bolts-Android": ("bolts-tasks:1.4.0", "bolts-tasks:1.4.1", "com.parse.bolts:bolts-tasks")}
        for comp, (old, new, coord) in cases.items():
            with self.subTest(comp):
                problems = sl.check_sources(None, sl.tree_versions(TREE.replace(old, new)), None)
                self.assertEqual(len(problems), 1, problems)
                self.assertTrue(problems[0].startswith(f"{comp}: the Gradle tree resolves {coord} to ["), problems)
        bolts = self.src("Bolts-Android")
        self.assertEqual((bolts["repo"], bolts["tag"], bolts["files"]),
                         ("BoltsFramework/Bolts-Android", "1.4.0", ["LICENSE", "PATENTS"]))

    def test_tag_must_be_one_of_the_installed_values(self):
        s = dict(self.src("Expo expo-font"), tag="45c60e10956764bbac6c62454890eeb25c74bbd7")
        self.assertEqual(sl.installed_problems(s, None),
                         ["Expo expo-font: tag '45c60e10956764bbac6c62454890eeb25c74bbd7' is in none of its installed values"])
        bad = dict(self.src("Hermes"), installed=[{"file": "../x", "text": "e0fc67142ec0763c6b6153ca2bf96df815539782"}])
        self.assertEqual(sl.installed_problems(bad, None), ["Hermes: bad installed entry '../x'"])
        tag = self.src("Hermes")["tag"]
        for e in ({"file": "x", "text": tag, "json": {"v": tag}}, {"file": "x"}):
            neither = dict(self.src("Hermes"), installed=[e, {"file": "y", "text": tag}])
            self.assertEqual(sl.installed_problems(neither, None), ["Hermes: bad installed entry 'x'"])

    def test_main_node_modules(self):
        with tempfile.TemporaryDirectory() as tmp:
            tr = Path(tmp) / "tree.txt"
            tr.write_text(TREE)
            nm = stub_node_modules(Path(tmp) / "nm")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(sl.main(["--tree", str(tr), "--node-modules", str(nm)]), 0)
            self.assertNotIn("installed packages not checked", out.getvalue())
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(sl.main(["--tree", str(tr), "--node-modules", str(Path(tmp) / "none")]), 2)
                (nm / "expo-secure-store/package.json").unlink()
                self.assertEqual(sl.main(["--tree", str(tr), "--node-modules", str(nm)]), 1)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(sl.main(["--tree", str(tr)]), 0)
            self.assertIn("installed packages not checked", out.getvalue())


if __name__ == "__main__":
    unittest.main()

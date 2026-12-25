"""Tests for scripts/static_licences.py (standard library only, no network)."""

import contextlib
import importlib.util
import io
import tempfile
import unittest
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
        self.assertEqual(missing, 2)
        self.assertEqual(len(seen), sum(len(s["files"]) for s in sl.SOURCES))
        self.assertIn("https://raw.githubusercontent.com/facebook/folly/v2024.11.18.00/LICENSE", seen)
        self.assertIn("===== fast_float 8.0.0: fastfloat/fast_float@v8.0.0/LICENSE-BOOST\n"
                      "(not fetched: HTTP 404)\n", text)
        self.assertIn("===== gflags 2.2.0: gflags/gflags@v2.2.0/COPYING.txt\n(not fetched: URLError)\n", text)
        self.assertIn("===== fmt 11.0.2: fmtlib/fmt@11.0.2/LICENSE\nLicence text\nline two\n", text)
        self.assertNotIn("\r", text)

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


if __name__ == "__main__":
    unittest.main()

"""Tests for scripts/maven_licence_files.py (standard library only, no network)."""

import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("maven_licence_files", REPO / "scripts" / "maven_licence_files.py")
mlf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mlf)

TREE = """releaseRuntimeClasspath - Runtime classpath of '/release'.
+--- androidx.annotation:annotation:1.8.1
+--- org.bouncycastle:bcprov-jdk15to18:1.79
+--- com.squareup.okio:okio:3.9.0
+--- com.facebook.react:react-android:0.81.5
+--- org.jetbrains.kotlin:kotlin-stdlib:2.1.20
\\--- host.exp.exponent:expo.modules.core:3.0.0
"""

APACHE = "Apache License\nVersion 2.0, January 2004\n"


def zip_bytes(files: dict) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


def put_cache(cache: Path, coord: str, ext: str, files: dict) -> Path:
    g, a, v = coord.split(":")
    d = cache / g / a / v / "0123abcd"
    d.mkdir(parents=True)
    p = d / f"{a}-{v}{ext}"
    p.write_bytes(zip_bytes(files))
    return p


def put_repo(repo: Path, coord: str, ext: str, files: dict) -> None:
    g, a, v = coord.split(":")
    d = repo.joinpath(*g.split("."), a, v)
    d.mkdir(parents=True)
    (d / f"{a}-{v}{ext}").write_bytes(zip_bytes(files))


class LicenceEntryNames(unittest.TestCase):
    def test_matches(self):
        for n in ["META-INF/LICENSE", "META-INF/LICENSE.txt", "LICENCE.md", "META-INF/NOTICE",
                  "notice.txt", "COPYING", "META-INF/LICENSES.txt", "META-INF/licenses/LICENSE-bsd"]:
            self.assertTrue(mlf.is_licence_entry(n), n)

    def test_rejects(self):
        for n in ["META-INF/licenses/", "a/LicenseManager.class", "Licenses.kt", "META-INF/MANIFEST.MF",
                  "res/raw/licensee.txt", "README.txt", "notification.xml"]:
            self.assertFalse(mlf.is_licence_entry(n), n)


class Collect(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        tmp = Path(self._tmp.name)
        self.tree = tmp / "tree.txt"
        self.tree.write_text(TREE)
        self.cache = tmp / "cache"
        self.repo = tmp / "node_modules"
        self.cache.mkdir()
        self.repo.mkdir()

    def tearDown(self):
        self._tmp.cleanup()

    def run_collect(self):
        return mlf.collect(self.tree, self.cache, [self.repo])

    def fill(self):
        # AAR with no file of its own but one in classes.jar.
        put_cache(self.cache, "androidx.annotation:annotation:1.8.1", ".aar",
                  {"AndroidManifest.xml": "<m/>", "classes.jar": zip_bytes({"META-INF/LICENSE.txt": APACHE})})
        # Jar with a CRLF licence and a notice; the licence text equals the one above once normalised.
        put_cache(self.cache, "org.bouncycastle:bcprov-jdk15to18:1.79", ".jar",
                  {"META-INF/NOTICE": "Bouncy notice\n", "META-INF/LICENSE": APACHE.replace("\n", "\r\n") + "\r\n\r\n",
                   "org/bouncycastle/License.class": b"\xca\xfe"})
        # Jar with no licence file.
        put_cache(self.cache, "com.squareup.okio:okio:3.9.0", ".jar", {"okio/Okio.class": b"\xca\xfe"})
        # Only in a Maven layout under --search.
        put_repo(self.repo, "host.exp.exponent:expo.modules.core:3.0.0", ".aar",
                 {"classes.jar": zip_bytes({"x.class": b""}), "libs/extra.jar": zip_bytes({"LICENSE": "MIT Expo\n"})})
        # A file that is not an archive.
        g = self.cache / "org.jetbrains.kotlin" / "kotlin-stdlib" / "2.1.20" / "ffff"
        g.mkdir(parents=True)
        (g / "kotlin-stdlib-2.1.20.jar").write_text("not a zip")
        # react-android is absent.

    def test_report(self):
        self.fill()
        text, counts = self.run_collect()
        self.assertEqual(counts["libraries"], 6)
        self.assertEqual(counts["with files"], 3)
        self.assertEqual(counts["texts"], 4)
        self.assertEqual(counts["distinct texts"], 3)
        self.assertEqual(counts["no archive"], 2)
        self.assertEqual(counts["no file"], 1)
        self.assertIn("  - com.facebook.react:react-android:0.81.5 (not in the Gradle cache)\n", text)
        self.assertIn("kotlin-stdlib:2.1.20 (not a readable archive: kotlin-stdlib-2.1.20.jar)", text)
        self.assertIn("Libraries without a licence file in the archive: 1\n  - com.squareup.okio:okio:3.9.0", text)
        self.assertIn("annotation-1.8.1.aar!/classes.jar!/META-INF/LICENSE.txt", text)
        self.assertIn("expo.modules.core-3.0.0.aar!/libs/extra.jar!/LICENSE", text)
        self.assertNotIn("License.class", text)
        self.assertNotIn("\r", text)
        # The CRLF copy is the same text as the first one, so it points back instead of repeating.
        self.assertEqual(text.count("Version 2.0, January 2004"), 1)
        self.assertIn("(same text as androidx.annotation:annotation:1.8.1 classes.jar!/META-INF/LICENSE.txt)", text)
        # Coordinate order, then entry name order.
        order = [text.index(s) for s in ("annotation-1.8.1.aar!/", "expo.modules.core-3.0.0.aar!/",
                                          "bcprov-jdk15to18-1.79.jar!/META-INF/LICENSE ",
                                          "bcprov-jdk15to18-1.79.jar!/META-INF/NOTICE")]
        self.assertEqual(order, sorted(order))

    def test_deterministic(self):
        self.fill()
        self.assertEqual(self.run_collect()[0], self.run_collect()[0])

    def test_cache_wins_over_search(self):
        put_cache(self.cache, "com.squareup.okio:okio:3.9.0", ".jar", {"LICENSE": "from cache"})
        put_repo(self.repo, "com.squareup.okio:okio:3.9.0", ".jar", {"LICENSE": "from repo"})
        text, _ = self.run_collect()
        self.assertIn("from cache", text)
        self.assertNotIn("from repo", text)

    def test_search_needs_maven_layout(self):
        d = self.repo / "flat"
        d.mkdir()
        (d / "okio-3.9.0.jar").write_bytes(zip_bytes({"LICENSE": "flat"}))
        text, counts = self.run_collect()
        self.assertNotIn("flat", text)
        self.assertEqual(counts["no archive"], 6)

    def put_files(self, coord: str, files: dict) -> None:
        g, a, v = coord.split(":")
        d = self.cache / g / a / v / "0123abcd"
        d.mkdir(parents=True)
        for name, data in files.items():
            (d / name).write_bytes(data)

    def test_classified_release_archive(self):
        lic = zip_bytes({"LICENSE": "release text"})
        self.put_files("com.facebook.react:react-android:0.81.5", {
            "react-android-0.81.5-debug.aar": zip_bytes({"LICENSE": "debug text"}),
            "react-android-0.81.5-release.aar": lic,
            "react-android-0.81.5-sources.jar": zip_bytes({"LICENSE": "sources text"}),
            "react-android-0.81.5.pom": b"<project/>"})
        text, _ = self.run_collect()
        self.assertIn("react-android-0.81.5-release.aar!/LICENSE", text)
        self.assertNotIn("debug text", text)
        self.assertNotIn("sources text", text)

    def test_single_classified_archive(self):
        self.put_files("com.squareup.okio:okio:3.9.0", {
            "okio-3.9.0-jvm.jar": zip_bytes({"LICENSE": "jvm text"}),
            "okio-3.9.0-javadoc.jar": zip_bytes({"LICENSE": "doc text"})})
        text, _ = self.run_collect()
        self.assertIn("okio-3.9.0-jvm.jar!/LICENSE", text)
        self.assertNotIn("doc text", text)

    def test_two_classified_archives_without_release_are_ambiguous(self):
        self.put_files("com.squareup.okio:okio:3.9.0", {
            "okio-3.9.0-a.jar": zip_bytes({"LICENSE": "a"}), "okio-3.9.0-b.jar": zip_bytes({"LICENSE": "b"})})
        text, _ = self.run_collect()
        self.assertIn("  - com.squareup.okio:okio:3.9.0 (cache holds: okio-3.9.0-a.jar, okio-3.9.0-b.jar)", text)

    OKIO = "com.squareup.okio:okio:3.9.0"

    @staticmethod
    def module_json(variants: list) -> bytes:
        return json.dumps({"formatVersion": "1.1", "variants": variants}).encode()

    @staticmethod
    def variant(usage: str, *urls: str, available_at: dict | None = None) -> dict:
        v = {"name": usage, "attributes": {"org.gradle.usage": usage}}
        if available_at:
            v["available-at"] = available_at
        else:
            v["files"] = [{"name": u.rsplit("/", 1)[-1], "url": u} for u in urls]
        return v

    def test_module_file_names_the_archive(self):
        # As okio 2.9.0's module file does (CI run 51686005906): the file is cached under its
        # name, okio-jvm-<v>.jar, while its url is okio-<v>.jar.
        runtime = {"name": "jvm-runtime", "attributes": {"org.gradle.usage": "java-runtime"},
                   "files": [{"name": "okio-jvm-3.9.0.jar", "url": "okio-3.9.0.jar"}]}
        self.put_files(self.OKIO, {
            "okio-3.9.0.module": self.module_json([
                self.variant("java-api", "okio-jvm-3.9.0.jar"), runtime,
                self.variant("kotlin-metadata", "okio-metadata-3.9.0.jar")]),
            "okio-3.9.0.pom": b"<project/>",
            "okio-jvm-3.9.0.jar": zip_bytes({"META-INF/LICENSE": "jvm text"}),
            "okio-metadata-3.9.0.jar": zip_bytes({"META-INF/LICENSE": "metadata text"})})
        text, _ = self.run_collect()
        self.assertIn("okio-jvm-3.9.0.jar!/META-INF/LICENSE", text)
        self.assertNotIn("metadata text", text)

    def test_module_file_cases_left_unresolved(self):
        cases = {
            "two runtime archives": ([self.variant("java-runtime", "okio-a-3.9.0.jar", "okio-b-3.9.0.jar")],
                                     ["okio-a-3.9.0.jar", "okio-b-3.9.0.jar"]),
            "archive not in the folder": ([self.variant("java-runtime", "okio-jvm-3.9.0.jar")], []),
            "no java-runtime variant": ([self.variant("kotlin-metadata", "okio-jvm-3.9.0.jar")],
                                        ["okio-jvm-3.9.0.jar"]),
            "url names it, name doesn't": ([{"name": "x", "attributes": {"org.gradle.usage": "java-runtime"},
                                             "files": [{"name": "okio-other-3.9.0.jar",
                                                        "url": "okio-jvm-3.9.0.jar"}]}],
                                           ["okio-jvm-3.9.0.jar"]),
            "redirect only": ([self.variant("java-runtime", available_at={
                "url": "../../okio-jvm/3.9.0/okio-jvm-3.9.0.module", "group": "com.squareup.okio",
                "module": "okio-jvm", "version": "3.9.0"})], ["okio-jvm-3.9.0.jar"]),
            "sources": ([self.variant("java-runtime", "okio-jvm-3.9.0-sources.jar")],
                        ["okio-jvm-3.9.0-sources.jar"]),
            "not json": (None, ["okio-jvm-3.9.0.jar"]),
            "not an archive": ([self.variant("java-runtime", "okio-3.9.0.klib")], ["okio-3.9.0.klib"]),
        }
        for name, (variants, archives) in cases.items():
            with self.subTest(name):
                self.tearDown()
                self.setUp()
                files = {a: zip_bytes({"LICENSE": a}) for a in archives}
                files["okio-3.9.0.module"] = b"{not json" if variants is None else self.module_json(variants)
                self.put_files(self.OKIO, files)
                text, _ = self.run_collect()
                self.assertIn("  - com.squareup.okio:okio:3.9.0 (cache holds: ", text)
                self.assertIn("okio-3.9.0.module", text.split("okio:3.9.0 (cache holds: ")[1].split("\n")[0])
                self.assertNotIn("okio:3.9.0 (Apache-2.0)", text)

    def test_unresolved_module_file_is_described_in_the_log(self):
        self.put_files(self.OKIO, {"okio-3.9.0.module": self.module_json([
            self.variant("java-api", "okio-jvm-3.9.0.jar"),
            self.variant("java-runtime", available_at={"group": "com.squareup.okio", "module": "okio-jvm",
                                                       "version": "3.9.0", "url": "../x.module"})])})
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            text, _ = self.run_collect()
        self.assertEqual(err.getvalue(), "no archive for com.squareup.okio:okio:3.9.0: okio-3.9.0.module: "
                         "java-api [java-api] -> okio-jvm-3.9.0.jar (url okio-jvm-3.9.0.jar); "
                         "java-runtime [java-runtime] -> available-at com.squareup.okio:okio-jvm:3.9.0\n")
        self.assertNotIn("java-api", text)  # the log only, not the committed file
        self.assertEqual(mlf.describe_module_file(self.cache / "nope.module"),
                         "nope.module: not readable as JSON")

    def test_metadata_only_is_explained(self):
        self.put_files("androidx.annotation:annotation:1.8.1", {
            "annotation-1.8.1.module": b"{}", "annotation-1.8.1.pom": b"<project/>"})
        text, _ = self.run_collect()
        self.assertIn("  - androidx.annotation:annotation:1.8.1 (cache holds: annotation-1.8.1.module, "
                      "annotation-1.8.1.pom)", text)

    def test_main_writes_file(self):
        self.fill()
        out = Path(self._tmp.name) / "out.txt"
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rc = mlf.main(["--out", str(out), "--tree", str(self.tree), "--cache", str(self.cache),
                           "--search", str(self.repo)])
        self.assertEqual(rc, 0)
        self.assertEqual(out.read_text(), self.run_collect()[0])
        self.assertIn("with files 3", buf.getvalue())

    def test_unknown_group_is_error(self):
        self.tree.write_text(TREE + "\\--- com.example.unknown:lib:1.0\n")
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            rc = mlf.main(["--out", str(Path(self._tmp.name) / "o"), "--tree", str(self.tree),
                           "--cache", str(self.cache)])
        self.assertEqual(rc, 2)


if __name__ == "__main__":
    unittest.main()

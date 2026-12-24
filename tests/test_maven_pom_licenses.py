"""Tests for scripts/maven_pom_licenses.py (standard library only, no network)."""

import contextlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("maven_pom_licenses", REPO / "scripts" / "maven_pom_licenses.py")
mpl = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mpl)

NS = 'xmlns="http://maven.apache.org/POM/4.0.0"'

TREE = """releaseRuntimeClasspath - Runtime classpath of '/release'.
+--- androidx.annotation:annotation:1.8.1
+--- com.parse.bolts:bolts-tasks:1.4.0
+--- com.squareup.okio:okio:3.9.0
+--- com.facebook.react:react-android:0.81.5
+--- org.jetbrains.kotlin:kotlin-stdlib:2.1.20
+--- org.bouncycastle:bcprov-jdk15to18:1.79
+--- commons-io:commons-io:2.6
\\--- host.exp.exponent:expo.modules.core:3.0.0
"""


def pom(licenses=(), parent=None, ns=True) -> str:
    lic = "".join(f"<license><name>{n}</name><url>{u}</url></license>" for n, u in licenses)
    par = ""
    if parent:
        g, a, v = parent
        par = f"<parent><groupId>{g}</groupId><artifactId>{a}</artifactId><version>{v}</version></parent>"
    lic_el = f"<licenses>{lic}</licenses>" if licenses else ""
    return f'<?xml version="1.0"?><project {NS if ns else ""}>{par}<modelVersion>4.0.0</modelVersion>{lic_el}</project>'


def put_cache(cache: Path, coord: str, text: str) -> None:
    g, a, v = coord.split(":")
    d = cache / g / a / v / "0123abcd"
    d.mkdir(parents=True)
    (d / f"{a}-{v}.pom").write_text(text)


def put_repo(repo: Path, coord: str, text: str) -> None:
    g, a, v = coord.split(":")
    d = repo.joinpath(*g.split("."), a, v)
    d.mkdir(parents=True)
    (d / f"{a}-{v}.pom").write_text(text)


class PomLicenses(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        tmp = Path(self._tmp.name)
        self.tree = tmp / "tree.txt"
        self.tree.write_text(TREE)
        self.cache = tmp / "cache"
        self.repo = tmp / "node_modules"
        c = self.cache
        put_cache(c, "androidx.annotation:annotation:1.8.1",
                  pom([("The Apache Software License, Version 2.0", "http://www.apache.org/licenses/LICENSE-2.0.txt")]))
        put_cache(c, "com.parse.bolts:bolts-tasks:1.4.0",
                  pom([("BSD License", "https://github.com/BoltsFramework/Bolts-Android/blob/master/LICENSE")], ns=False))
        # okio: licence declared on the parent only
        put_cache(c, "com.squareup.okio:okio:3.9.0", pom(parent=("com.squareup.okio", "okio-parent", "3.9.0")))
        put_cache(c, "com.squareup.okio:okio-parent:3.9.0",
                  pom([("The Apache Software License, Version 2.0", "")]))
        put_cache(c, "org.jetbrains.kotlin:kotlin-stdlib:2.1.20", pom([("GNU General Public License", "")]))
        put_cache(c, "org.bouncycastle:bcprov-jdk15to18:1.79",
                  pom([("Bouncy Castle Licence", "https://www.bouncycastle.org/licence.html")]))
        # commons-io: no licence anywhere, parent missing
        put_cache(c, "commons-io:commons-io:2.6", pom(parent=("org.apache.commons", "commons-parent", "42")))
        # host.exp.exponent: only in a node_modules Maven repository
        put_repo(self.repo / "expo-modules-core" / "android" / "maven", "host.exp.exponent:expo.modules.core:3.0.0",
                 pom([("MIT", "https://opensource.org/licenses/MIT")]))
        # react-android: no POM at all

    def tearDown(self):
        self._tmp.cleanup()

    def rows(self, search=True):
        rows, counts = mpl.report(self.tree, self.cache, [self.repo] if search else [])
        return {r[0]: r for r in rows}, counts

    def test_direct_licence_matches(self):
        rows, _ = self.rows()
        self.assertEqual(rows["androidx.annotation:annotation:1.8.1"][1], "match")
        self.assertEqual(rows["org.bouncycastle:bcprov-jdk15to18:1.79"][1], "match")

    def test_pom_without_namespace(self):
        rows, _ = self.rows()
        r = rows["com.parse.bolts:bolts-tasks:1.4.0"]
        self.assertEqual(r[1], "match")
        self.assertIn("BSD License", r[3])

    def test_licence_inherited_from_parent(self):
        rows, _ = self.rows()
        r = rows["com.squareup.okio:okio:3.9.0"]
        self.assertEqual(r[1], "match")
        self.assertEqual(r[4], "com.squareup.okio:okio-parent:3.9.0")

    def test_other_family_is_reported(self):
        rows, _ = self.rows()
        self.assertEqual(rows["org.jetbrains.kotlin:kotlin-stdlib:2.1.20"][1], "unclassified")

    def test_missing_pom_and_missing_parent(self):
        rows, _ = self.rows()
        self.assertEqual(rows["com.facebook.react:react-android:0.81.5"][1], "no-pom")
        r = rows["commons-io:commons-io:2.6"]
        self.assertEqual(r[1], "no-parent-pom")
        self.assertEqual(r[4], "org.apache.commons:commons-parent:42")

    def test_search_directory(self):
        rows, _ = self.rows()
        self.assertEqual(rows["host.exp.exponent:expo.modules.core:3.0.0"][1], "match")
        rows, _ = self.rows(search=False)
        self.assertEqual(rows["host.exp.exponent:expo.modules.core:3.0.0"][1], "no-pom")

    def test_differs(self):
        put_cache(self.cache, "com.facebook.react:react-android:0.81.5", pom([("Apache License 2.0", "")]))
        rows, _ = self.rows()
        self.assertEqual(rows["com.facebook.react:react-android:0.81.5"][1], "differs")

    def test_parent_cycle_stops(self):
        put_cache(self.cache, "com.facebook.react:react-android:0.81.5",
                  pom(parent=("com.facebook.react", "react-android", "0.81.5")))
        rows, _ = self.rows()
        self.assertEqual(rows["com.facebook.react:react-android:0.81.5"][1], "no-licence")

    def test_family(self):
        self.assertEqual(mpl.family("MIT (Expo)"), "mit")
        self.assertEqual(mpl.family("BSD-style (Bolts licence; not yet confirmed)"), "bsd")
        self.assertEqual(mpl.family("Bouncy Castle Licence (MIT-style)"), "bouncy-castle")
        self.assertEqual(mpl.family("Apache-2.0"), "apache")
        self.assertIsNone(mpl.family("Submit form"))  # "mit" inside a word is not MIT

    def test_main_prints_report_and_exits_zero(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = mpl.main(["--tree", str(self.tree), "--cache", str(self.cache), "--search", str(self.repo)])
        self.assertEqual(code, 0)
        text = out.getvalue()
        block = text.split("POM_LICENSES_BEGIN\n")[1].split("POM_LICENSES_END")[0].strip().splitlines()
        self.assertEqual(len(block), 8)
        self.assertTrue(all(len(line.split("\t")) == 5 for line in block))
        self.assertIn("8 libraries: match 5, no-parent-pom 1, no-pom 1, unclassified 1", text)

    def test_main_unreadable_tree(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = mpl.main(["--tree", str(self.tree.parent / "missing.txt"), "--cache", str(self.cache)])
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()

"""Tests for scripts/generate_notices.py (standard library only, no network)."""

import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("generate_notices", REPO / "scripts" / "generate_notices.py")
gn = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gn)


TREE = """> Task :app:dependencies

releaseRuntimeClasspath - Runtime classpath of '/release'.
+--- org.jetbrains.kotlin:kotlin-stdlib:2.1.20
|    +--- org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.8.0 -> 2.1.20 (c)
|    \\--- org.jetbrains:annotations:13.0 -> 23.0.0
+--- project :expo
|    +--- project :everwilt-seed
|    |    \\--- androidx.media3:media3-exoplayer:1.4.1
|    |         \\--- androidx.annotation:annotation:1.3.0 -> 1.8.1
|    +--- com.facebook.react:react-native:+ -> com.facebook.react:react-android:0.81.5 (*)
|    \\--- com.facebook.react:react-android -> 0.81.5 (*)
\\--- com.google.guava:listenablefuture:1.0 -> 9999.0-empty-to-avoid-conflict-with-guava

releaseRuntimeOnly - Runtime only dependencies for 'release' sources. (n)
\\--- com.example:not-in-the-classpath:1.0 (n)
"""


SO_LIST = "# header\nx86_64/libreactnative.so: libc.so, libm.so\n"
SO_WITH_CRYPTO = ("# header\narm64-v8a/libcrypto.so: libc.so, libdl.so\n"
                  "arm64-v8a/libexpo-sqlite.so: libc.so, libcrypto.so, liblog.so\n"
                  "x86_64/libcrypto.so: (none)\n")


def make_root(tmp: Path, packages: dict, gradle: dict | None = None, sqlcipher: bool = True,
              tree: str | None = TREE, so_list: str | None = SO_LIST) -> Path:
    (tmp / "package-lock.json").write_text(json.dumps({"lockfileVersion": 3, "packages": packages}))
    plugins = [["expo-sqlite", {"useSQLCipher": sqlcipher}], "expo-font"]
    (tmp / "app.json").write_text(json.dumps({"expo": {"plugins": plugins}}))
    for module, text in (gradle or {}).items():
        d = tmp / "modules" / module / "android"
        d.mkdir(parents=True)
        (d / "build.gradle").write_text(text)
    if tree is not None:
        (tmp / gn.ANDROID_TREE).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.ANDROID_TREE).write_text(tree)
    if so_list is not None:
        (tmp / gn.ANDROID_SO).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.ANDROID_SO).write_text(so_list)
    return tmp


def run(root: Path, *args: str) -> tuple[int, str]:
    err = io.StringIO()
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
        rc = gn.main(list(args), root=root)
    return rc, err.getvalue()


BASE = {
    "": {"name": "app", "version": "0.1.0"},
    "node_modules/a": {"version": "1.0.0", "license": "MIT"},
    "node_modules/b/node_modules/a": {"version": "1.0.0", "license": "MIT"},
    "node_modules/b": {"version": "2.0.0", "license": "ISC"},
    "node_modules/devonly": {"version": "3.0.0", "license": "MIT", "dev": True},
    "node_modules/local": {"resolved": "modules/local", "link": True},
    "node_modules/nolic": {"version": "0.1.0"},
    "node_modules/plat-x": {"version": "1.2.0", "license": "MPL-2.0", "optional": True},
}


class RepoFile(unittest.TestCase):
    def test_committed_file_is_current(self):
        rc, err = run(REPO, "--check")
        self.assertEqual(rc, 0, err)


class Inventory(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_npm_selection(self):
        root = make_root(self.tmp, BASE)
        pkgs = {(p["name"], p["version"]): p for p in gn.npm_packages(root)}
        self.assertEqual(set(pkgs), {("a", "1.0.0"), ("b", "2.0.0"), ("nolic", "0.1.0"), ("plat-x", "1.2.0")})
        self.assertEqual(len(pkgs[("a", "1.0.0")]["paths"]), 2)  # nested copy deduplicated
        self.assertEqual(pkgs[("nolic", "0.1.0")]["license"], "Not declared")
        self.assertTrue(pkgs[("plat-x", "1.2.0")]["optional"])
        self.assertFalse(pkgs[("a", "1.0.0")]["optional"])

    def test_render_groups_and_native(self):
        gradle = {"m-seed": "dependencies {\n  implementation 'androidx.media3:media3-exoplayer:1.4.1'\n"
                            "  testImplementation 'junit:junit:4.13.2'\n}\n"}
        out = gn.render(make_root(self.tmp, BASE, gradle))
        self.assertIn("| AndroidX Media3 | `androidx.media3:media3-exoplayer:1.4.1` | Apache-2.0 | m-seed |", out)
        self.assertNotIn("junit", out)
        self.assertIn("SQLCipher", out)
        self.assertIn("### MIT\n\n- a 1.0.0\n", out)
        self.assertIn("- plat-x 1.2.0 (optional)", out)
        self.assertNotIn("devonly", out)
        self.assertIn("4 packages", out)

    def test_no_sqlcipher_row_without_plugin_option(self):
        out = gn.render(make_root(self.tmp, BASE, sqlcipher=False))
        self.assertNotIn("SQLCipher", out)

    def test_unknown_native_dependency_is_an_error(self):
        root = make_root(self.tmp, BASE, {"m": "  implementation 'com.example:thing:1.0'\n"})
        rc, err = run(root)
        self.assertEqual(rc, 2)
        self.assertIn("com.example:thing", err)
        self.assertFalse((root / gn.OUT_NAME).exists())

    def test_check_detects_stale_and_current(self):
        root = make_root(self.tmp, BASE)
        self.assertEqual(run(root, "--check")[0], 1)  # missing file
        self.assertEqual(run(root)[0], 0)
        self.assertEqual(run(root, "--check")[0], 0)
        lock = json.loads((root / "package-lock.json").read_text())
        lock["packages"]["node_modules/new"] = {"version": "1.0.0", "license": "MIT"}
        (root / "package-lock.json").write_text(json.dumps(lock))
        self.assertEqual(run(root, "--check")[0], 1)

    def test_texts_collects_license_files(self):
        root = make_root(self.tmp, BASE)
        a = root / "node_modules" / "a"
        a.mkdir(parents=True)
        (a / "LICENSE").write_text("Copyright (c) Example\nMIT text")
        (a / "LICENSE-APACHE").write_text("Apache text")
        (a / "README.md").write_text("not a licence file")
        (root / "node_modules" / "b").mkdir()
        out = self.tmp / "texts.txt"
        rc, err = run(root, "--texts", str(out))
        self.assertEqual(rc, 0, err)
        text = out.read_text()
        self.assertIn("===== a 1.0.0 (MIT): LICENSE\nCopyright (c) Example", text)
        self.assertIn("===== a 1.0.0 (MIT): LICENSE-APACHE\nApache text", text)
        self.assertNotIn("not a licence file", text)
        self.assertIn("  - b 2.0.0 (ISC)\n", text)
        self.assertIn("  - plat-x 1.2.0 (MPL-2.0): not installed on this machine", text)

    def test_android_tree_parsing(self):
        self.assertEqual(gn.parse_android_tree(TREE), [
            "androidx.annotation:annotation:1.8.1",
            "androidx.media3:media3-exoplayer:1.4.1",
            "com.facebook.react:react-android:0.81.5",
            "com.google.guava:listenablefuture:9999.0-empty-to-avoid-conflict-with-guava",
            "org.jetbrains.kotlin:kotlin-stdlib:2.1.20",
            "org.jetbrains:annotations:23.0.0",
        ])  # constraints (c), projects, repeats and other configurations left out
        with self.assertRaises(gn.NoticeError):
            gn.parse_android_tree("no tree here\n")
        with self.assertRaises(gn.NoticeError):
            gn.parse_android_tree("releaseRuntimeClasspath - x\n+--- odd:coordinate\n")

    def test_android_section_rendered_by_licence(self):
        out = gn.render(make_root(self.tmp, BASE))
        self.assertIn("6 libraries in the Android app's Gradle runtime classpath", out)
        self.assertIn("| Apache-2.0 | 5 |", out)
        self.assertIn("### MIT\n\n- `com.facebook.react:react-android:0.81.5`\n", out)
        self.assertNotIn("not-in-the-classpath", out)

    def test_unknown_maven_group_is_an_error(self):
        tree = TREE.replace("com.google.guava:listenablefuture:1.0", "org.example:lib:1.0")
        rc, err = run(make_root(self.tmp, BASE, tree=tree))
        self.assertEqual(rc, 2)
        self.assertIn("org.example", err)

    def test_missing_android_tree_is_an_error(self):
        rc, err = run(make_root(self.tmp, BASE, tree=None))
        self.assertEqual(rc, 2)
        self.assertIn("android-runtime-classpath.txt", err)

    def test_android_tree_compare(self):
        root = make_root(self.tmp, BASE)
        built = self.tmp / "native-dependencies.txt"
        built.write_text("Downloading...\n" + TREE.replace("(*)", ""))  # same libraries, other text
        self.assertEqual(run(root, "--android-tree", str(built))[0], 0)
        built.write_text(TREE.replace("annotation:1.3.0 -> 1.8.1", "annotation:1.3.0 -> 1.9.0"))
        rc, err = run(root, "--android-tree", str(built))
        self.assertEqual(rc, 1)
        self.assertIn("added: androidx.annotation:annotation:1.9.0", err)
        self.assertIn("removed: androidx.annotation:annotation:1.8.1", err)
        built.write_text("BUILD FAILED\n")
        self.assertEqual(run(root, "--android-tree", str(built))[0], 2)

    OKHTTP_TREE = TREE.replace("+--- project :expo\n",
                               "+--- com.squareup.okhttp3:okhttp:3.14.9 -> 4.9.2\n+--- project :expo\n")
    PSL = ("===== com.squareup.okhttp3:okhttp:4.9.2 (Apache-2.0): okhttp-4.9.2.jar!"
           "/okhttp3/internal/publicsuffix/NOTICE [bf7402a9d890]\n"
           "Note that publicsuffixes.gz is compiled from The Public Suffix List:\n\n"
           "It is subject to the terms of the Mozilla Public License, v. 2.0:\n")

    def write_texts(self, root: Path, text: str) -> None:
        (root / gn.ANDROID_TEXTS).write_text("Android library licence files, collected ...\n"
                                             "Libraries without an archive: 0\n\n" + text)

    def test_embedded_component_listed_from_its_licence_file(self):
        root = make_root(self.tmp, BASE, tree=self.OKHTTP_TREE)
        other = ("===== commons-io:commons-io:2.6 (Apache-2.0): commons-io-2.6.jar!/META-INF/NOTICE.txt "
                 "[04caed11bcb1]\nApache Commons IO\n\n")
        self.write_texts(root, other + self.PSL)
        out = gn.render(root)
        self.assertIn("| The Public Suffix List (OkHttp's `publicsuffixes.gz`) | inside "
                      "`com.squareup.okhttp3:okhttp:4.9.2` (`okhttp3/internal/publicsuffix/NOTICE`) | "
                      "MPL-2.0 (as OkHttp's `publicsuffix/NOTICE` states) | OkHttp |", out)
        # the row sits in the native components table, before SQLCipher
        self.assertLess(out.index("Public Suffix List"), out.index("SQLCipher Community Edition"))
        self.assertLess(out.index("Public Suffix List"), out.index("## Android libraries"))

    def test_embedded_component_skipped_without_its_library(self):
        root = make_root(self.tmp, BASE)  # no okhttp, no licence-files file needed
        self.assertNotIn("Public Suffix List", gn.render(root))

    def test_embedded_component_evidence_is_checked(self):
        root = make_root(self.tmp, BASE, tree=self.OKHTTP_TREE)
        rc, err = run(root)
        self.assertEqual(rc, 2)
        self.assertIn("android-licence-files.txt is missing", err)
        cases = {
            "other version": (self.PSL.replace("okhttp:4.9.2", "okhttp:4.12.0"), "has no"),
            "other path": (self.PSL.replace("publicsuffix/NOTICE", "publicsuffix/LICENSE"), "has no"),
            "licence changed": (self.PSL.replace("Mozilla Public License, v. 2.0", "Apache"), "no longer says"),
            "pointer": (self.PSL.split("\n")[0] + "\n(same text as a:b:1 X)\n", "pointer"),
            "bad header": ("===== not a header\n" + self.PSL, "unrecognised entry header"),
        }
        for name, (text, msg) in cases.items():
            with self.subTest(name):
                self.write_texts(root, text)
                rc, err = run(root)
                self.assertEqual(rc, 2)
                self.assertIn(msg, err)

    def test_committed_licence_files_parse(self):
        entries = gn.licence_file_entries((REPO / gn.ANDROID_TEXTS).read_text(encoding="utf-8"))
        self.assertEqual(len(entries), 6)
        self.assertIn(("com.squareup.okhttp3:okhttp:4.9.2", "okhttp3/internal/publicsuffix/NOTICE"), entries)

    OPENSSL_ROW = ("| OpenSSL `libcrypto` 3.3.2 (prebuilt, `io.github.ronickg:openssl:3.3.2-1`) | "
                   "`libcrypto.so` in the APK | Apache-2.0 (OpenSSL 3.x) | expo-sqlite (SQLCipher's crypto) |")

    def test_so_component_listed_while_its_so_ships(self):
        out = gn.render(make_root(self.tmp, BASE, so_list=SO_WITH_CRYPTO))
        self.assertIn(self.OPENSSL_ROW, out)
        self.assertLess(out.index("OpenSSL `libcrypto`"), out.index("SQLCipher Community Edition"))
        self.assertEqual(out.count("OpenSSL `libcrypto`"), 1)  # two ABIs, one row

    def test_so_component_skipped_without_its_so(self):
        self.assertNotIn("OpenSSL", gn.render(make_root(self.tmp, BASE)))

    def test_so_component_evidence_is_checked(self):
        root = make_root(self.tmp, BASE, so_list=SO_WITH_CRYPTO.replace("libc.so, libcrypto.so, ", "libc.so, "))
        rc, err = run(root)
        self.assertEqual(rc, 2)
        self.assertIn("libexpo-sqlite.so no longer needs libcrypto.so", err)
        root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, so_list=SO_WITH_CRYPTO)
        gradle = root / "node_modules" / "expo-sqlite" / "android" / "build.gradle"
        gradle.parent.mkdir(parents=True)
        gradle.write_text("dependencies {\n  compileOnly 'io.github.ronickg:openssl:3.3.2-1'\n}\n")
        self.assertIn(self.OPENSSL_ROW, gn.render(root))
        gradle.write_text("dependencies {\n  compileOnly 'io.github.ronickg:openssl:3.5.0-1'\n}\n")
        rc, err = run(root)
        self.assertEqual(rc, 2)
        self.assertIn("no longer has", err)

    def test_native_libs_file_required_and_parsed_strictly(self):
        rc, err = run(make_root(self.tmp, BASE, so_list=None))
        self.assertEqual(rc, 2)
        self.assertIn("android-native-libs.txt is missing", err)
        for bad in ("libcrypto.so: libc.so\n", "x86_64/libcrypto.so libc.so\n", "x86_64/libcrypto: libc.so\n"):
            with self.subTest(bad):
                rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, so_list=bad))
                self.assertEqual(rc, 2)
                self.assertIn("unrecognised line", err)

    def test_native_libs_merge_abis_and_none(self):
        libs = gn.parse_native_libs(SO_WITH_CRYPTO + "x86_64/libalone.so: (none)\n")
        self.assertEqual(libs["libcrypto.so"], {"libc.so", "libdl.so"})
        self.assertEqual(libs["libalone.so"], set())

    def test_committed_native_libs_parse(self):
        libs = gn.parse_native_libs((REPO / gn.ANDROID_SO).read_text(encoding="utf-8"))
        self.assertEqual(len(libs), 16)
        self.assertIn("libcrypto.so", libs["libexpo-sqlite.so"])
        self.assertEqual(libs["libcrypto.so"], {"libc.so", "libdl.so"})

    def test_texts_needs_node_modules(self):
        root = make_root(self.tmp, BASE)
        rc, err = run(root, "--texts", str(self.tmp / "t.txt"))
        self.assertEqual(rc, 2)
        self.assertIn("node_modules", err)


if __name__ == "__main__":
    unittest.main()

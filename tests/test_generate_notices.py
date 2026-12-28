"""Tests for scripts/generate_notices.py (standard library only, no network)."""

import contextlib
import importlib.util
import io
import json
import re
import tempfile
import unittest
from unittest import mock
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


def origins_for(so_list: str, overrides: dict | None = None) -> str:
    """An ANDROID_ORIGINS file for a native-libs list: react-android for every .so, except
    libcrypto.so (expo-sqlite's build, as the OpenSSL row expects) and any `overrides`."""
    abis: dict[str, set] = {}
    for ln in so_list.splitlines():
        if ln.strip() and not ln.startswith("#"):
            abi, _, rest = ln.partition("/")
            abis.setdefault(rest.split(":", 1)[0], set()).add(abi)
    out = ["# header"]
    for so in sorted(abis):
        a = ", ".join(sorted(abis[so]))
        origin = (overrides or {}).get(so) or ("built node_modules/expo-sqlite/android" if so == "libcrypto.so"
                                               else "maven com.facebook.react:react-android:0.81.5")
        out.append(f"{so} [{a}]: " + ("(unknown)" if origin == "(unknown)" else
                                      "; ".join(f"{o} [{a}]" for o in origin.split("; "))))
    return "\n".join(out) + "\n"


def so_texts(change: dict | None = None) -> str:
    """A STATIC_TEXTS file with the texts of the SO_COMPONENTS rows that have one; `change` maps a
    row's `text` to (version, body) instead."""
    out = ["# header"]
    for c in gn.SO_COMPONENTS:
        if "text" in c:
            version, body = (change or {}).get(c["text"], (c["version"], f"Licence\n{c['text_marker']}\nend"))
            out += [f"===== {c['name']} {version}: {c['text']}", body]
    return "\n".join(out) + "\n"


def installed_texts(change: dict | None = None) -> str:
    """An INSTALLED_TEXTS file with SQLCIPHER's text and the libc++ row's texts; `change` maps a
    text's key to (version, body) instead, or to None to leave it out."""
    lcxx = next(c for c in gn.SO_COMPONENTS if "installed" in c)
    entries = [("SQLCipher", gn.SQLCIPHER["version"], gn.SQLCIPHER["text"], gn.SQLCIPHER["text_marker"])]
    entries += [(n, lcxx["installed_version"], t["text"], t["text_marker"])
                for n, t in zip(("LLVM libc++", "LLVM libc++abi"), lcxx["installed"])]
    out = ["# header"]
    for name, version, key, marker in entries:
        if change and key in change:
            if change[key] is None:
                continue
            version, body = change[key]
        else:
            body = f"(lines 1-3 of the file)\n\nLicence\n{marker}\nend"
        out += [f"===== {name} {version}: {key}", body]
    return "\n".join(out) + "\n"


def own_licence_files(tree: str, skip: tuple = ()) -> str:
    """ANDROID_TEXTS entries giving every library of `tree` (but `skip`'s "group:artifact"s) a LICENSE of its own."""
    out = []
    for coord in gn.parse_android_tree(tree):
        if coord.rsplit(":", 1)[0] not in skip:
            out.append(f"===== {coord} (X): {coord.split(':')[1]}.jar!/META-INF/LICENSE [000000000000]\nLicence\n")
    return "".join(out)


def licence_files(tree: str, without: tuple = (), body: str = "", no_archive: tuple = ()) -> str:
    """An ANDROID_TEXTS file: `no_archive` and `without` (coordinates) listed at the top, the other libraries
    of `tree` with a LICENSE of their own, then `body`."""
    head = ["Android library licence files, collected ...", f"Libraries without an archive: {len(no_archive)}"]
    head += [f"  - {c} (cache holds: x.pom)" for c in no_archive]
    head += [f"Libraries without a licence file in the archive: {len(without)}"]
    head += [f"  - {c}" for c in without]
    skip = tuple(c.rsplit(":", 1)[0] for c in (*without, *no_archive))
    return "\n".join(head) + "\n" + own_licence_files(tree, skip) + body


def library_texts(change: dict | None = None, drop: tuple = ()) -> str:
    """A STATIC_TEXTS file with the static texts of ANDROID_LIBRARY_TEXTS (each at its key's version,
    with every marker); `change` maps a key to (version, body) instead, `drop` leaves keys out."""
    out = ["# header"]
    for r in gn.ANDROID_LIBRARY_TEXTS:
        if r["file"] != "static" or r["text"] in drop:
            continue
        version = {"bcgit/bc-java@r1rv79/LICENSE.md": "1.79", "facebook/fresco@v3.6.0/LICENSE": "3.6.0",
                   "androidx/media@1.4.1/LICENSE": "1.4.1"}.get(r["text"]) or LIB_TEXT_VERSIONS[r["prefix"]]
        for part in [r, *r.get("also", [])]:
            if part["text"] in drop:
                continue
            body = "Licence\n" + "\n".join(part["markers"]) + "\nend"
            v = version
            if change and part["text"] in change:
                v, body = change[part["text"]]
            out += [f"===== {r['name']} {v}: {part['text']}", body]
    return "\n".join(out) + "\n"


def make_root(tmp: Path, packages: dict, gradle: dict | None = None, sqlcipher: bool = True,
              tree: str | None = TREE, so_list: str | None = SO_LIST, origins: str | None = "auto",
              bundle: str | None = "# header\nb@2.0.0\n", texts: str | None = "auto",
              installed: str | None = "auto", android_texts: str | None = "auto") -> Path:
    """`texts` "auto" writes so_texts() when so_list ships a library of an SO_COMPONENTS row with a text.
    `installed` "auto" writes installed_texts(). `android_texts` "auto" gives every library of `tree`
    a licence file of its own."""
    (tmp / "package-lock.json").write_text(json.dumps({"lockfileVersion": 3, "packages": packages}))
    plugins = [["expo-sqlite", {"useSQLCipher": sqlcipher}], "expo-font"]
    (tmp / "app.json").write_text(json.dumps({"expo": {"plugins": plugins}}))
    for module, text in (gradle or {}).items():
        d = tmp / "modules" / module / "android"
        d.mkdir(parents=True)
        (d / "build.gradle").write_text(text)
    if bundle is not None:
        (tmp / gn.JS_BUNDLE).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.JS_BUNDLE).write_text(bundle)
    if tree is not None:
        (tmp / gn.ANDROID_TREE).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.ANDROID_TREE).write_text(tree)
    if so_list is not None:
        (tmp / gn.ANDROID_SO).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.ANDROID_SO).write_text(so_list)
    if origins == "auto" and so_list is not None:
        try:
            origins = origins_for(so_list)
        except ValueError:
            origins = None
    if origins not in (None, "auto"):
        (tmp / gn.ANDROID_ORIGINS).write_text(origins)
    if texts == "auto":
        texts = so_texts() if so_list and any(f"/{c['so']}:" in so_list for c in gn.SO_COMPONENTS
                                              if "text" in c) else None
    if texts is not None:
        (tmp / gn.STATIC_TEXTS).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.STATIC_TEXTS).write_text(texts)
    if android_texts == "auto":
        android_texts = licence_files(tree) if tree is not None else None
    if android_texts is not None:
        (tmp / gn.ANDROID_TEXTS).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.ANDROID_TEXTS).write_text(android_texts)
    if installed == "auto":
        installed = installed_texts()
    if installed is not None:
        (tmp / gn.INSTALLED_TEXTS).parent.mkdir(parents=True, exist_ok=True)
        (tmp / gn.INSTALLED_TEXTS).write_text(installed)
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
        t = gn.NATIVE_TEXTS["androidx.media3:media3-exoplayer"]
        texts = f"# header\n===== AndroidX Media3 1.4.1: {t['text']}\n{t['text_marker']}\n"
        out = gn.render(make_root(self.tmp, BASE, gradle, texts=texts))
        self.assertIn("| AndroidX Media3 | `androidx.media3:media3-exoplayer:1.4.1` | Apache-2.0 | m-seed |", out)
        self.assertNotIn("junit", out)
        self.assertIn("SQLCipher", out)
        self.assertIn("### MIT\n\n- a 1.0.0\n", out)
        self.assertIn("- plat-x 1.2.0 (optional)", out)
        self.assertNotIn("devonly", out)
        self.assertIn("4 packages", out)

    def test_bundled_packages_marked(self):
        lock = dict(BASE, **{"node_modules/@s/c": {"version": "4.0.0", "license": "MIT"}})
        out = gn.render(make_root(self.tmp, lock, bundle="# header\n\n@s/c@4.0.0\nb@2.0.0\n"))
        self.assertIn("- @s/c 4.0.0 (in the JS bundle)\n", out)
        self.assertIn("- b 2.0.0 (in the JS bundle)\n", out)
        self.assertIn("- a 1.0.0\n", out)
        self.assertIn("2 of them have code in the app's JavaScript bundle", out)
        self.assertIn("| MIT | 2 | 1 |", out)
        self.assertIn("| ISC | 1 | 1 |", out)

    def test_bundled_packages_checked(self):
        cases = {
            None: "js-bundle-packages.txt is missing",
            "# only a header\n": "names no package",
            "b@2.0.0\nb@2.0.0\n": "is repeated",
            "b@2.0.1\n": "b@2.0.1 is not an inventoried package",
            "devonly@3.0.0 (dev)\n": "devonly@3.0.0 is a dev package",
            "devonly@3.0.0\n": "not an inventoried package",
            "local@1.0.0\n": "not an inventoried package",
            "b 2.0.0\n": "not a name@version line",
            "@s@1.0.0\n": "not a name@version line",
            "b@\n": "not a name@version line",
            "b@2.0.0 \n": "not a name@version line",
        }
        for i, (bundle, message) in enumerate(cases.items()):
            d = self.tmp / str(i)
            d.mkdir()
            rc, err = run(make_root(d, BASE, bundle=bundle))
            self.assertEqual(rc, 2, (bundle, err))
            self.assertIn(message, err, bundle)

    def test_committed_bundle_list_is_inventoried(self):
        bundled = gn.bundled_packages(REPO, gn.npm_packages(REPO))
        self.assertGreater(len(bundled), 0)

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
                                             "Libraries without an archive: 0\n\n"
                                             + own_licence_files(self.OKHTTP_TREE, ("com.squareup.okhttp3:okhttp",))
                                             + text)

    def test_embedded_component_listed_from_its_licence_file(self):
        root = make_root(self.tmp, BASE, tree=self.OKHTTP_TREE, texts=library_texts())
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
        root = make_root(self.tmp, BASE, tree=self.OKHTTP_TREE, android_texts=None, texts=library_texts())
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
        self.assertEqual(out.count(self.OPENSSL_ROW), 1)  # two ABIs, one row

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

    def test_so_component_text_is_checked(self):
        ossl = next(c for c in gn.SO_COMPONENTS if c["so"] == "libcrypto.so")
        key = ossl["text"]
        cases = {
            "missing file": (None, "static-licence-texts.txt is missing"),
            "no entry": ("# header\n", f"has no text for {key}"),
            "not fetched": (so_texts({key: ("3.3.2", "(not fetched: HTTP 404)")}), f"has no text for {key}"),
            "other version": (so_texts({key: ("3.4.0", f"x\n{ossl['text_marker']}")}), "is for version 3.4.0"),
            "phrase gone": (so_texts({key: ("3.3.2", "Licence\nend")}), "no longer says"),
        }
        for name, (texts, msg) in cases.items():
            with self.subTest(name):
                root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, so_list=SO_WITH_CRYPTO, texts=texts)
                rc, err = run(root)
                self.assertEqual(rc, 2)
                self.assertIn(msg, err)
        with mock.patch.dict(ossl, {"version": "3.4.0"}):
            rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, so_list=SO_WITH_CRYPTO,
                                    texts=so_texts()))
        self.assertEqual(rc, 2)
        self.assertIn("doesn't name", err)

    BC_GRADLE = {"everwilt-argon2": "dependencies {\n  implementation 'org.bouncycastle:bcprov-jdk15to18:1.79'\n}\n"}

    def test_native_dependency_text_is_checked(self):
        t = gn.NATIVE_TEXTS["org.bouncycastle:bcprov-jdk15to18"]
        good = f"# header\n===== Bouncy Castle 1.79: {t['text']}\nCopyright\n{t['text_marker']}\n"
        out = gn.render(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, gradle=self.BC_GRADLE, texts=good))
        self.assertIn("| Bouncy Castle | `org.bouncycastle:bcprov-jdk15to18:1.79` |", out)
        self.assertIn("native libraries and of Bouncy Castle, fetched by CI", out)
        cases = {
            "missing file": (None, self.BC_GRADLE, "static-licence-texts.txt is missing"),
            "other version declared": (good, {"everwilt-argon2": self.BC_GRADLE["everwilt-argon2"].replace("1.79", "1.80")},
                                       "is for version 1.79"),
            "phrase gone": (good.replace(t["text_marker"], "someone else"), self.BC_GRADLE, "no longer says"),
            "not fetched": (good.replace(f"Copyright\n{t['text_marker']}", "(not fetched: HTTP 404)"),
                            self.BC_GRADLE, "has no text for"),
        }
        for name, (texts, gradle, msg) in cases.items():
            with self.subTest(name):
                rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, gradle=gradle, texts=texts))
                self.assertEqual(rc, 2)
                self.assertIn(msg, err)

    MEDIA3_GRADLE = {"everwilt-seed": "dependencies {\n  implementation 'androidx.media3:media3-exoplayer:1.4.1'\n}\n"}

    def test_media3_text_is_checked(self):
        t = gn.NATIVE_TEXTS["androidx.media3:media3-exoplayer"]
        self.assertEqual(t["text"], "androidx/media@1.4.1/LICENSE")
        good = f"# header\n===== AndroidX Media3 1.4.1: {t['text']}\nApache License\n{t['text_marker']}\n"
        out = gn.render(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, gradle=self.MEDIA3_GRADLE, texts=good))
        self.assertIn("| AndroidX Media3 | `androidx.media3:media3-exoplayer:1.4.1` |", out)
        self.assertIn("native libraries and of AndroidX Media3, fetched by CI", out)
        self.assertNotIn("the texts of AndroidX Media3", out)
        cases = {
            "other version declared": (good, {"everwilt-seed": self.MEDIA3_GRADLE["everwilt-seed"].replace("1.4.1", "1.5.0")},
                                       "is for version 1.4.1"),
            "phrase gone": (good.replace(t["text_marker"], "Version 3"), self.MEDIA3_GRADLE, "no longer says"),
            "no entry": ("# header\n", self.MEDIA3_GRADLE, "has no text for androidx/media@1.4.1/LICENSE"),
        }
        for name, (texts, gradle, msg) in cases.items():
            with self.subTest(name):
                rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, gradle=gradle, texts=texts))
                self.assertEqual(rc, 2)
                self.assertIn(msg, err)

    def test_committed_texts_hold_every_native_text(self):
        texts = gn.parse_static_texts((REPO / gn.STATIC_TEXTS).read_text(encoding="utf-8"))
        for coord, t in gn.NATIVE_TEXTS.items():
            with self.subTest(coord):
                self.assertIn(t["text"], texts)
                self.assertIn(t["text_marker"], texts[t["text"]][1])

    def test_texts_paragraph_names_what_is_missing(self):
        out = gn.render(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, so_list=SO_WITH_CRYPTO))
        self.assertIn("native libraries and of OpenSSL, fetched by CI", out)
        self.assertIn("are in `docs/notices/static-licence-texts.txt`.\n", out)
        self.assertNotIn("Not included yet", out)
        self.assertIn("The licence texts of SQLCipher, copied by CI from the files the build used", out)
        self.assertIn("are in `docs/notices/installed-licence-texts.txt` (CI fails when they change).", out)
        out = gn.render(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, sqlcipher=False, installed=None))
        self.assertIn("are in `docs/notices/static-licence-texts.txt`.\n", out)
        self.assertNotIn("installed-licence-texts.txt", out)

    def test_sqlcipher_text_is_checked(self):
        c = gn.SQLCIPHER
        key = c["text"]
        out = gn.render(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE))
        self.assertIn("| SQLCipher Community Edition 4.7.0 (Zetetic LLC), built on SQLite | bundled by "
                      "expo-sqlite 16.0.10 (`useSQLCipher`) | BSD-3-Clause (Zetetic LLC); SQLite is public "
                      "domain | encrypted database |", out)
        cases = {
            "missing file": (None, "installed-licence-texts.txt is missing"),
            "no entry": (installed_texts({key: None}), f"installed-licence-texts.txt has no text for {key}"),
            "other version": (installed_texts({key: ("4.8.0", f"x\n{c['text_marker']}")}),
                              "installed-licence-texts.txt: " + key + " is for version 4.8.0, SQLCIPHER has 4.7.0"),
            "phrase gone": (installed_texts({key: ("4.7.0", "Copyright (c) 2008-2025, ZETETIC LLC")}),
                            "no longer says"),
        }
        for name, (installed, msg) in cases.items():
            with self.subTest(name):
                rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, installed=installed))
                self.assertEqual(rc, 2)
                self.assertIn(msg, err)
        # Not read without useSQLCipher (and no libc++_shared.so in the APK).
        rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, sqlcipher=False, installed=None))
        self.assertEqual(rc, 0, err)

    def test_sqlcipher_version_checked_against_lockfile_and_source(self):
        pkgs = dict(BASE, **{"node_modules/expo-sqlite": {"version": "16.0.10", "license": "MIT"}})
        root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), pkgs)
        self.assertIn("SQLCipher Community Edition 4.7.0", gn.render(root))
        src = root / gn.SQLCIPHER["source"]
        src.parent.mkdir(parents=True)
        for line, ok in (("#define CIPHER_VERSION_NUMBER 4.7.0", True), ("#define  CIPHER_VERSION_NUMBER  4.7.0 ", True),
                         ("#define CIPHER_VERSION_NUMBER 4.7.01", False), ("#define CIPHER_VERSION_NUMBER 4.8.0", False),
                         ("// #define CIPHER_VERSION_NUMBER 4.7.0", False)):
            with self.subTest(line):
                src.write_text(f"/* x */\n{line}\n#define CIPHER_VERSION_BUILD community\n")
                rc, err = run(root)
                self.assertEqual(rc, 0 if ok else 2, err)
                if not ok:
                    self.assertIn("doesn't define CIPHER_VERSION_NUMBER 4.7.0", err)
        src.unlink()
        moved = dict(pkgs, **{"node_modules/expo-sqlite": {"version": "16.0.11", "license": "MIT"}})
        rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), moved))
        self.assertEqual(rc, 2)
        self.assertIn("package-lock.json has expo-sqlite 16.0.11, SQLCIPHER has 16.0.10", err)
        with mock.patch.dict(gn.SQLCIPHER, {"expo_sqlite": "16.0.11"}):
            rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), moved))
        self.assertEqual(rc, 2)
        self.assertIn("isn't for expo-sqlite 16.0.11", err)

    def test_committed_installed_texts_hold_every_installed_text(self):
        texts = gn.parse_static_texts((REPO / gn.INSTALLED_TEXTS).read_text(encoding="utf-8"), gn.INSTALLED_TEXTS)
        wanted = [(gn.SQLCIPHER["text"], gn.SQLCIPHER["version"], gn.SQLCIPHER["text_marker"])]
        for c in gn.SO_COMPONENTS:
            wanted += [(t["text"], c["installed_version"], t["text_marker"]) for t in c.get("installed", [])]
        self.assertEqual(sorted(texts), sorted(k for k, _, _ in wanted))
        for key, version, marker in wanted:
            with self.subTest(key):
                self.assertEqual(texts[key][0], version)
                self.assertIn(marker, texts[key][1])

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

    LIBS = ("# header\narm64-v8a/libappmodules.so: libc.so\narm64-v8a/libc++_shared.so: libc.so\n"
            "arm64-v8a/libexpo-sqlite.so: libc++_shared.so\narm64-v8a/libreactnative.so: libc++_shared.so\n"
            "x86_64/libreactnative.so: libc++_shared.so\n")
    ORIGINS = {"libappmodules.so": "built android/app",
               "libc++_shared.so": "maven com.facebook.react:react-android:0.81.5; ndk 27.1.12297006",
               "libexpo-sqlite.so": "built node_modules/expo-sqlite/android"}
    PKGS = {**BASE, "node_modules/react-native": {"version": "0.81.5", "license": "MIT"},
            "node_modules/expo-sqlite": {"version": "16.0.10", "license": "MIT"}}

    def test_every_native_library_accounted_for(self):
        out = gn.render(make_root(self.tmp, self.PKGS, so_list=self.LIBS,
                                  origins=origins_for(self.LIBS, self.ORIGINS)))
        table = out[out.index("## Native libraries in the APK"):out.index("## Android libraries")]
        self.assertIn("| `libappmodules.so` | arm64-v8a | JavaScript packages: react-native 0.81.5 (MIT), "
                      "built in `android/app` |", table)
        # The SO_COMPONENTS row wins over the AAR copies of libc++.
        self.assertIn("| `libc++_shared.so` | arm64-v8a | Native components: LLVM libc++", table)
        self.assertIn("| `libexpo-sqlite.so` | arm64-v8a | JavaScript packages: expo-sqlite 16.0.10 (MIT), "
                      "built in `node_modules/expo-sqlite/android` |", table)
        self.assertIn("| `libreactnative.so` | arm64-v8a, x86_64 | Android libraries: "
                      "`com.facebook.react:react-android:0.81.5` |", table)
        self.assertIn("| LLVM libc++ and libc++abi (`libc++_shared.so`, Android NDK 27.1.12297006) | "
                      "`libc++_shared.so` in the APK | Apache-2.0 WITH LLVM-exception", out)
        self.assertIn("The licence texts of SQLCipher and LLVM libc++ with libc++abi, copied by CI", out)

    def test_libcxx_texts_are_checked(self):
        lcxx = next(c for c in gn.SO_COMPONENTS if c["so"] == "libc++_shared.so")
        cxx, abi = (t["text"] for t in lcxx["installed"])
        cases = {
            "missing file": (None, "installed-licence-texts.txt is missing"),
            "no libc++": (installed_texts({cxx: None}), f"has no text for {cxx}"),
            "no libc++abi": (installed_texts({abi: None}), f"has no text for {abi}"),
            "other NDK": (installed_texts({abi: ("27.0.12077973", "x\nThe libc++abi library is dual licensed")}),
                          f"{abi} is for version 27.0.12077973, libc++_shared.so in SO_COMPONENTS has 27.1.12297006"),
            "libc++abi phrase gone": (installed_texts({abi: ("27.1.12297006", "The libc++ library is dual licensed")}),
                                      "no longer says 'The libc++abi library is dual licensed'"),
        }
        for name, (installed, msg) in cases.items():
            with self.subTest(name):
                root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), self.PKGS, so_list=self.LIBS,
                                 origins=origins_for(self.LIBS, self.ORIGINS), sqlcipher=False, installed=installed)
                rc, err = run(root)
                self.assertEqual(rc, 2)
                self.assertIn(msg, err)
        with mock.patch.dict(lcxx, {"installed_version": "27.0.12077973"}):
            root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), self.PKGS, so_list=self.LIBS,
                             origins=origins_for(self.LIBS, self.ORIGINS))
            rc, err = run(root)
        self.assertEqual(rc, 2)
        self.assertIn("installed_version '27.0.12077973', which its line", err)
        # Without libc++_shared.so in the APK and without useSQLCipher, the file isn't needed.
        rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, sqlcipher=False, installed=None))
        self.assertEqual(rc, 0, err)

    def check_error(self, message: str, so_list: str | None = None, origins: str | None = None,
                    packages: dict | None = None) -> None:
        so_list = so_list or self.LIBS
        root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), packages or self.PKGS, so_list=so_list,
                         origins=origins if origins is not None else origins_for(so_list, self.ORIGINS))
        rc, err = run(root)
        self.assertEqual(rc, 2, err)
        self.assertIn(message, err)

    def test_unaccounted_native_library_is_an_error(self):
        for so, origin in [("libappmodules.so", "(unknown)"),
                           ("libappmodules.so", "built node_modules/other/android"),
                           ("libexpo-sqlite.so", "built android/app"),
                           ("libexpo-sqlite.so", "maven com.example:not-in-tree:1.0"),
                           ("libexpo-sqlite.so", "ndk 27.1.12297006")]:
            with self.subTest(so=so, origin=origin):
                self.check_error(f"{so} is not accounted for", origins=origins_for(self.LIBS,
                                                                                   {**self.ORIGINS, so: origin}))

    def test_origin_must_cover_every_abi(self):
        partial = origins_for(self.LIBS, self.ORIGINS).replace(
            "libreactnative.so [arm64-v8a, x86_64]: maven com.facebook.react:react-android:0.81.5 [arm64-v8a, x86_64]",
            "libreactnative.so [arm64-v8a, x86_64]: maven com.facebook.react:react-android:0.81.5 [arm64-v8a]")
        self.check_error("libreactnative.so is not accounted for", origins=partial)

    def test_origins_must_match_the_native_libs(self):
        self.check_error("list different libraries (libextra.so)",
                         origins=origins_for(self.LIBS + "x86_64/libextra.so: (none)\n", self.ORIGINS))
        self.check_error("is for ['arm64-v8a', 'x86_64'], the APK ships ['arm64-v8a']",
                         origins=origins_for(self.LIBS + "x86_64/libappmodules.so: libc.so\n", self.ORIGINS))
        rc, err = run(make_root(Path(tempfile.mkdtemp(dir=self.tmp)), self.PKGS, so_list=self.LIBS, origins=None))
        self.assertEqual(rc, 2)
        self.assertIn("android-so-origins.txt is missing", err)

    def test_origins_parsed_strictly(self):
        for bad in ("libx.so: maven a:b:c [x86_64]", "libx.so [x86_64]: maven a:b:c",
                    "libx.so [x86_64]: jar a:b:c [x86_64]", "libx.so [x86_64]: (unknown)\nlibx.so [x86_64]: (unknown)"):
            with self.subTest(bad):
                with self.assertRaises(gn.NoticeError):
                    gn.parse_origins(bad)

    def test_built_package_must_be_in_the_lockfile(self):
        self.check_error("expo-sqlite is not in package-lock.json",
                         packages={k: v for k, v in self.PKGS.items() if k != "node_modules/expo-sqlite"})

    def test_so_component_origin_is_checked(self):
        self.check_error("libc++_shared.so has no origin ndk 27.",
                         origins=origins_for(self.LIBS, {**self.ORIGINS,
                                                         "libc++_shared.so": "maven com.facebook.react:react-android:0.81.5"}))
        crypto = self.LIBS + "arm64-v8a/libcrypto.so: libc.so\n"
        crypto = crypto.replace("arm64-v8a/libexpo-sqlite.so: libc++_shared.so", "arm64-v8a/libexpo-sqlite.so: libcrypto.so")
        self.check_error("libcrypto.so has no origin built node_modules/expo-sqlite/android", so_list=crypto,
                         origins=origins_for(crypto, {**self.ORIGINS, "libcrypto.so": "built android/app"}))

    def test_committed_origins_account_for_every_library(self):
        origins = gn.parse_origins((REPO / gn.ANDROID_ORIGINS).read_text(encoding="utf-8"))
        self.assertEqual(set(origins), set(gn.parse_native_libs((REPO / gn.ANDROID_SO).read_text(encoding="utf-8"))))
        self.assertTrue(all(o["origins"] for o in origins.values()))

    def test_texts_needs_node_modules(self):
        root = make_root(self.tmp, BASE)
        rc, err = run(root, "--texts", str(self.tmp / "t.txt"))
        self.assertEqual(rc, 2)
        self.assertIn("node_modules", err)


STATIC_SO = ("# header\nx86_64/libjsi.so: libc.so\nx86_64/libnative-imagetranscoder.so: libc.so\n"
             "x86_64/libreactnative.so: libc.so\narm64-v8a/libreactnative.so: libc.so\n"
             "x86_64/libstatic-webp.so: libc.so\n")
STATIC_TREE = TREE.replace("+--- project :expo\n", "+--- com.facebook.fresco:fresco:3.6.0\n+--- project :expo\n")


def static_markers(drop: tuple = ()) -> str:
    """A markers file giving every STATIC_COMPONENTS marker for its libraries, on both ABIs."""
    libs: dict[str, set] = {}
    for c in gn.STATIC_COMPONENTS:
        for so in c["so"]:
            for abi in ("arm64-v8a", "x86_64"):
                if c["marker"] and (abi, so, c["marker"]) not in drop:
                    libs.setdefault(f"{abi}/{so}", set()).add(c["marker"])
    return "# header\n" + "".join(f"{k}: {'; '.join(sorted(v)) or '(none)'}\n" for k, v in sorted(libs.items()))


HEADER_SO = "".join(f"{abi}/{so}: libc.so\n" for so in sorted(gn.HEADER_CODE) for abi in ("arm64-v8a", "x86_64"))
# The markers CI found in the header-code libraries (docs/notices/android-so-markers.txt).
HEADER_FOUND = {"libappmodules.so": "folly", "libexpo-modules-core.so": "double-conversion; folly",
                "libhermestooling.so": "folly; google:: (glog or gflags)",
                "libreact_codegen_safeareacontext.so": "folly; google:: (glog or gflags)"}


def header_markers(change: dict | None = None) -> str:
    """static_markers() plus the header-code libraries on both ABIs; `change` maps
    "<abi>/<so>" to its markers line instead."""
    lines = [f"{abi}/{so}: {found}" for so, found in sorted(HEADER_FOUND.items()) for abi in ("arm64-v8a", "x86_64")]
    out = []
    for ln in lines:
        lib = ln.split(":", 1)[0]
        if change and lib in change:
            ln = f"{lib}: {change.pop(lib)}"
        out.append(ln)
    out += [f"{lib}: {found}" for lib, found in (change or {}).items()]
    return static_markers() + "".join(f"{ln}\n" for ln in out)


def static_texts(change: dict | None = None) -> str:
    out = ["# header"]
    for c in gn.STATIC_COMPONENTS:
        name, version, body = c["component"], c["version"], f"Licence\n{c['text_marker']}\nend"
        if change and c["text"] in change:
            version, body = change[c["text"]]
        out += [f"===== {name} {version}: {c['text']}", body]
    return "\n".join(out) + "\n"


class StaticComponents(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def root(self, markers: str | None = None, texts: str | None = None, so_list: str = STATIC_SO,
             tree: str = STATIC_TREE) -> Path:
        root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, so_list=so_list, tree=tree)
        if markers is not None:
            (root / gn.ANDROID_MARKERS).write_text(markers)
        if texts is not None:
            (root / gn.STATIC_TEXTS).write_text(texts)
        return root

    def error(self, root: Path) -> str:
        rc, err = run(root)
        self.assertEqual(rc, 2, err)
        return err

    def test_rows_listed_and_named_per_library(self):
        out = gn.render(self.root(static_markers(), static_texts()))
        self.assertIn("| folly 2024.11.18.00 | linked into `libjsi.so`, `libreactnative.so` | Apache-2.0 |", out)
        self.assertIn("| libjpeg-turbo 2.1.5.1 | linked into `libnative-imagetranscoder.so` |", out)
        self.assertIn("statically linked: libjpeg-turbo 2.1.5.1 |", out)
        line = next(ln for ln in out.splitlines() if ln.startswith("| `libreactnative.so`"))
        self.assertIn("statically linked: folly 2024.11.18.00, double-conversion 1.1.6", line)
        self.assertIn("fmt 11.0.2, boost (headers) 1_83_0", line)

    def test_rows_skipped_without_their_libraries_and_files_not_needed(self):
        out = gn.render(self.root(so_list=SO_LIST))  # no markers or texts file
        self.assertNotIn("folly", out)
        partial = STATIC_SO.replace("x86_64/libjsi.so: libc.so\n", "")
        out = gn.render(self.root(static_markers(), static_texts(), so_list=partial))
        self.assertNotIn("folly 2024", out)
        self.assertIn("libjpeg-turbo 2.1.5.1", out)

    def test_evidence_files_required(self):
        self.assertIn(str(gn.ANDROID_MARKERS), self.error(self.root(None, static_texts())))
        self.assertIn(str(gn.STATIC_TEXTS), self.error(self.root(static_markers(), None)))

    def test_marker_checked_on_every_abi(self):
        err = self.error(self.root(static_markers(drop=(("arm64-v8a", "libreactnative.so", "glog"),)),
                                   static_texts()))
        self.assertIn("arm64-v8a/libreactnative.so has no marker 'glog'", err)
        err = self.error(self.root(static_markers(drop=(("x86_64", "libreactnative.so", "glog"),)), static_texts()))
        self.assertIn("x86_64/libreactnative.so has no marker 'glog'", err)
        # x86_64-only libraries don't need an arm64 line
        self.assertEqual(run(self.root(static_markers(drop=(("arm64-v8a", "libjsi.so", "folly"),)),
                                       static_texts()))[0], 0)

    def test_markers_file_parsed_strictly(self):
        self.assertIn("unrecognised", self.error(self.root(static_markers() + "x86_64/libjsi.so folly\n",
                                                           static_texts())))
        self.assertIn("repeated", self.error(self.root(static_markers() + "x86_64/libjsi.so: folly\n",
                                                       static_texts())))

    def test_texts_checked(self):
        folly = "facebook/folly@v2024.11.18.00/LICENSE"
        self.assertIn("has no text for", self.error(self.root(
            static_markers(), static_texts({folly: ("2024.11.18.00", "(not fetched: HTTP 404)")}))))
        self.assertIn("is for version", self.error(self.root(
            static_markers(), static_texts({folly: ("2025.01.01.00", "Apache License")}))))
        self.assertIn("no longer says", self.error(self.root(
            static_markers(), static_texts({folly: ("2024.11.18.00", "MIT License")}))))
        missing = "\n".join(ln for ln in static_texts().splitlines() if folly not in ln) + "\n"
        self.assertIn("has no text for", self.error(self.root(static_markers(), missing)))
        twice = static_texts() + f"===== folly 2024.11.18.00: {folly}\nApache License\n"
        self.assertIn("listed twice", self.error(self.root(static_markers(), twice)))

    def test_pinned_library_must_stay_at_its_version(self):
        out = gn.render(self.root(static_markers(), static_texts()))
        self.assertIn("| libwebp 1.3.2 | linked into `libstatic-webp.so` |", out)
        moved = STATIC_TREE.replace("fresco:fresco:3.6.0", "fresco:fresco:3.7.0")
        err = self.error(self.root(static_markers(), static_texts(), tree=moved))
        self.assertIn("no longer has com.facebook.fresco:fresco:3.6.0", err)

    def test_texts_key_shared_only_with_the_same_text(self):
        parsed = gn.parse_static_texts("# h\n===== a 1: x/y@c/L\nMIT\n===== b 2: x/y@c/L\nMIT\n===== c 2: x/y@c/L\nMIT\n")
        self.assertEqual(parsed, {"x/y@c/L": ("1 2 2", "MIT")})
        for v in ("1", "2"):
            gn.check_text(parsed, "x/y@c/L", v, "MIT", "w")
        with self.assertRaisesRegex(gn.NoticeError, "is for version 1 2 2, w has 3"):
            gn.check_text(parsed, "x/y@c/L", "3", "MIT", "w")
        with self.assertRaisesRegex(gn.NoticeError, "x/y@c/L is listed twice with different texts"):
            gn.parse_static_texts("===== a 1: x/y@c/L\nMIT\n===== b 2: x/y@c/L\n(not fetched: HTTP 503)\n")

    def test_texts_body_keeps_lines_until_next_header(self):
        parsed = gn.parse_static_texts("# h\n===== a 1: x/y@1/L\none\n=====\ntwo\n===== b 2: x/z@2/L\nthree\n")
        self.assertEqual(parsed, {"x/y@1/L": ("1", "one\n=====\ntwo"), "x/z@2/L": ("2", "three")})

    def test_installed_sources_checked(self):
        root = self.root(static_markers(), static_texts())
        cmake = root / gn.RN_THIRD_PARTY["source"]
        cmake.parent.mkdir(parents=True)
        cmake.write_text(f"add_library(folly_runtime STATIC x)\n{gn.RN_THIRD_PARTY['line']}\n")
        toml = root / gn.RN_VERSIONS
        toml.parent.mkdir(parents=True)
        versions = {c["toml"]: c["version"] for c in gn.STATIC_COMPONENTS if "toml" in c}
        toml.write_text("[versions]\n" + "".join(f'{k}="{v}"\n' for k, v in versions.items()))
        self.assertEqual(run(root)[0], 0)
        toml.write_text(toml.read_text().replace('fmt="11.0.2"', 'fmt="11.1.4"'))
        self.assertIn("fmt is '11.1.4'", self.error(root))
        toml.write_text("[versions]\n" + "".join(f'{k}="{v}"\n' for k, v in versions.items()))
        cmake.write_text("target_link_libraries(folly_runtime glog double-conversion boost fast_float)\n")
        self.assertIn("no longer has", self.error(root))

    def test_header_code_listed_per_library_and_component(self):
        out = gn.render(self.root(header_markers(), static_texts(), so_list=STATIC_SO + HEADER_SO))
        self.assertIn("| folly 2024.11.18.00 | linked into `libjsi.so`, `libreactnative.so`; header code in "
                      "`libappmodules.so`, `libexpo-modules-core.so`, `libhermestooling.so`, "
                      "`libreact_codegen_safeareacontext.so` | Apache-2.0 |", out)
        self.assertIn("| glog 0.3.5 | linked into `libjsi.so`, `libreactnative.so`; header code in "
                      "`libhermestooling.so`, `libreact_codegen_safeareacontext.so` |", out)
        self.assertIn("| fast_float 8.0.0 | linked into `libjsi.so`, `libreactnative.so` |", out)
        line = next(ln for ln in out.splitlines() if ln.startswith("| `libexpo-modules-core.so`"))
        self.assertTrue(line.endswith("; header code: folly 2024.11.18.00, double-conversion 1.1.6 |"), line)
        line = next(ln for ln in out.splitlines() if ln.startswith("| `libreactnative.so`"))
        self.assertNotIn("header code", line)
        # glog's own word counts as well as google::
        out = gn.render(self.root(header_markers({"x86_64/libhermestooling.so": "folly; glog"}), static_texts(),
                                  so_list=STATIC_SO + HEADER_SO))
        self.assertIn("`libhermestooling.so`, `libreact_codegen_safeareacontext.so` |", out)

    def test_header_code_marker_checked_on_every_abi(self):
        for lib in ("arm64-v8a/libhermestooling.so", "x86_64/libhermestooling.so"):
            err = self.error(self.root(header_markers({lib: "folly"}), static_texts(),
                                       so_list=STATIC_SO + HEADER_SO))
            self.assertIn(f"{lib} has no marker of glog", err)
        err = self.error(self.root(header_markers({"x86_64/libappmodules.so": "(none)"}), static_texts(),
                                   so_list=STATIC_SO + HEADER_SO))
        self.assertIn("x86_64/libappmodules.so has no marker of folly", err)

    def test_header_code_marker_not_listed_is_an_error(self):
        err = self.error(self.root(header_markers({"arm64-v8a/libappmodules.so": "fast_float; folly"}),
                                   static_texts(), so_list=STATIC_SO + HEADER_SO))
        self.assertIn("arm64-v8a/libappmodules.so has a marker of fast_float", err)
        other = STATIC_SO + HEADER_SO + "x86_64/libother.so: libc.so\n"
        err = self.error(self.root(header_markers({"x86_64/libother.so": "google:: (glog or gflags)"}),
                                   static_texts(), so_list=other))
        self.assertIn("x86_64/libother.so has a marker of glog", err)
        # a library with none of those markers needs no entry
        self.assertEqual(run(self.root(header_markers({"x86_64/libother.so": "giflib API"}), static_texts(),
                                       so_list=other))[0], 0)

    def test_header_code_needs_a_static_row(self):
        with mock.patch.dict(gn.HEADER_CODE, {"libappmodules.so": ["folly", "giflib"]}):
            err = self.error(self.root(header_markers(), static_texts(), so_list=STATIC_SO + HEADER_SO))
        self.assertIn("lists giflib, which is not linked into", err)
        # without libjsi.so and libreactnative.so nothing is listed as header code
        partial = (STATIC_SO + HEADER_SO).replace("x86_64/libjsi.so: libc.so\n", "")
        out = gn.render(self.root(header_markers(), static_texts(), so_list=partial))
        self.assertNotIn("header code", out.split("## Android libraries")[0].split("| Library |")[1])

    def test_committed_evidence_supports_the_header_code(self):
        self.assertEqual(set(gn.header_code(REPO, gn.static_components(REPO))), set(gn.HEADER_CODE))

    def test_committed_evidence_supports_the_rows(self):
        self.assertEqual(len(gn.static_components(REPO)), len(gn.STATIC_COMPONENTS))
        markers = gn.parse_markers((REPO / gn.ANDROID_MARKERS).read_text(encoding="utf-8"))
        self.assertEqual({k.split("/", 1)[1] for k in markers},
                         set(gn.parse_native_libs((REPO / gn.ANDROID_SO).read_text(encoding="utf-8"))))


LIB_TREE = """releaseRuntimeClasspath - Runtime classpath of '/release'.
+--- androidx.core:core:1.13.1
+--- com.facebook.fresco:fresco:3.6.0
+--- com.facebook.react:react-android:0.81.5
+--- org.bouncycastle:bcprov-jdk15to18:1.79
+--- com.facebook.yoga:proguard-annotations:1.19.0
+--- androidx.documentfile:documentfile:1.1.0
\\--- org.jetbrains.kotlin:kotlin-stdlib-common:2.1.20
"""
LIB_WITHOUT = ("androidx.core:core:1.13.1", "com.facebook.fresco:fresco:3.6.0",
               "com.facebook.react:react-android:0.81.5", "org.bouncycastle:bcprov-jdk15to18:1.79",
               "com.facebook.yoga:proguard-annotations:1.19.0")
LIB_NO_ARCHIVE = ("org.jetbrains.kotlin:kotlin-stdlib-common:2.1.20",)
# The versions library_texts() gives the entries of the per-library rules (Hermes, the Expo modules).
LIB_TEXT_VERSIONS = {"com.facebook.react:hermes-android:": "0.81.5",
                     "expo.modules.asset:expo.modules.asset:": "12.0.14",
                     "host.exp.exponent:expo.modules.crypto:": "15.0.9",
                     "com.facebook.yoga:proguard-annotations:": "1.19.0",
                     "com.facebook.infer.annotation:infer-annotation:": "0.18.0",
                     "com.parse.bolts:bolts-tasks:": "1.4.0",
                     "host.exp.exponent:expo.modules.documentpicker:": "14.0.8",
                     "host.exp.exponent:expo.modules.filesystem:": "19.0.24",
                     "host.exp.exponent:expo.modules.font:": "14.0.12",
                     "host.exp.exponent:expo.modules.keepawake:": "15.0.8",
                     "host.exp.exponent:expo.modules.screencapture:": "8.0.10",
                     "host.exp.exponent:expo.modules.securestore:": "15.0.8"}
EXPO_SHARED = ("host.exp.exponent:expo.modules.documentpicker:14.0.8", "host.exp.exponent:expo.modules.keepawake:15.0.8",
               "host.exp.exponent:expo.modules.securestore:15.0.8", "com.facebook.react:hermes-android:0.81.5")
RN_LICENSE = ("===== react-native 0.81.5 (MIT): LICENSE\nMIT License\n\n"
              "Copyright (c) Meta Platforms, Inc. and affiliates.\n\nPermission is hereby granted\n")


class AndroidLibraryTexts(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def root(self, android_texts: str | None = None, texts: str | None = None, npm: str | None = RN_LICENSE,
             tree: str = LIB_TREE) -> Path:
        if android_texts is None:
            android_texts = licence_files(tree, LIB_WITHOUT, no_archive=LIB_NO_ARCHIVE)
        root = make_root(Path(tempfile.mkdtemp(dir=self.tmp)), BASE, tree=tree, android_texts=android_texts,
                         texts=library_texts() if texts is None else texts)
        if npm is not None:
            (root / gn.NPM_TEXTS).write_text("Third-party licence texts ...\nPackages without a licence file: 0\n\n"
                                             "===== a 1.0.0 (MIT): LICENSE\nMIT\n\n" + npm)
        return root

    def error(self, root: Path) -> str:
        rc, err = run(root)
        self.assertEqual(rc, 2, err)
        return err

    def test_each_library_without_a_file_tied_to_a_text(self):
        out = gn.render(self.root())
        para = next(ln for ln in out.splitlines() if ln.startswith("The LICENSE and NOTICE files shipped"))
        self.assertIn("6 libraries ship no licence file of their own", para)
        self.assertIn("Bouncy Castle's `LICENSE.md` (entry `bcgit/bc-java@r1rv79/LICENSE.md` in "
                      "`docs/notices/static-licence-texts.txt`) for `org.bouncycastle:bcprov-jdk15to18:1.79`", para)
        self.assertIn("Fresco's `LICENSE` (entry `facebook/fresco@v3.6.0/LICENSE` in "
                      "`docs/notices/static-licence-texts.txt`) for `com.facebook.fresco:fresco:3.6.0`", para)
        self.assertIn("React Native's `LICENSE` (entry `react-native 0.81.5 (MIT): LICENSE` in "
                      "`docs/notices/npm-licence-texts.txt`) for `com.facebook.react:react-android:0.81.5`", para)
        # kotlin-stdlib-common has no archive; documentfile has a file of its own
        self.assertIn("the Apache License 2.0 (entry `androidx/media@1.4.1/LICENSE` in "
                      "`docs/notices/static-licence-texts.txt`) for the 2 Apache-2.0 libraries", para)
        self.assertIn("Yoga's `LICENSE` (entry `facebook/yoga@v1.19.0/LICENSE` in "
                      "`docs/notices/static-licence-texts.txt`) for `com.facebook.yoga:proguard-annotations:1.19.0`", para)
        self.assertNotIn("Not included yet", para)
        self.assertIn("These Apache-2.0 libraries ship no NOTICE file either. The source repositories of Core "
                      "(`platform/frameworks/support@3be294a272164cf1920219d3e09cbabfefeb1de6`, 1 library) and Kotlin "
                      "(`JetBrains/kotlin@v2.1.20`, 1 library) have no NOTICE file at the root at those revisions", para)
        self.assertNotIn("not checked yet", para)

    def test_apache_notice_sources_need_prefix_and_version(self):
        coords = ["androidx.media3:media3-common:1.4.1", "androidx.media3:media3-common:1.4.2",
                  "androidx.core:core:1.13.1", "androidx.core:core-ktx:1.13.1", "androidx.core:core-splashscreen:1.13.1",
                  "androidx.appcompat:appcompat:1.7.0",
                  "androidx.appcompat:appcompat-resources:1.2.0", "org.jetbrains.kotlin:kotlin-stdlib:2.1.20",
                  "org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.8.20", "org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.8.20",
                  "org.jetbrains:annotations:23.0.0", "org.jetbrains:annotations:13.0"]
        checked, unchecked = gn.apache_notice_sources(coords)
        self.assertEqual([(s["project"], c) for s, c in checked],
                         [("Media3", ["androidx.media3:media3-common:1.4.1"]),
                          ("AppCompat", ["androidx.appcompat:appcompat:1.7.0"]),
                          ("Core", ["androidx.core:core-ktx:1.13.1", "androidx.core:core:1.13.1"]),
                          ("Kotlin", ["org.jetbrains.kotlin:kotlin-stdlib:2.1.20"]),
                          ("Kotlin", ["org.jetbrains.kotlin:kotlin-stdlib-jdk8:1.8.20"]),
                          ("JetBrains annotations", ["org.jetbrains:annotations:23.0.0"])])
        # a module of the group at the same version that the entry doesn't name stays unchecked
        self.assertEqual(unchecked, ["androidx.appcompat:appcompat-resources:1.2.0",
                                     "androidx.core:core-splashscreen:1.13.1",
                                     "androidx.media3:media3-common:1.4.2", "org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.8.20",
                                     "org.jetbrains:annotations:13.0"])
        sentence = gn.apache_notice_sentence(coords)
        self.assertIn("Media3 (`androidx/media@1.4.1`, 1 library), AppCompat "
                      "(`platform/frameworks/support@31e0791ed498d528e1ee51f54e0c7cd334729997`, 1 library), "
                      "Core (`platform/frameworks/support@3be294a272164cf1920219d3e09cbabfefeb1de6`, 2 libraries), "
                      "Kotlin (`JetBrains/kotlin@v2.1.20`, 1 library), Kotlin (`JetBrains/kotlin@v1.8.20`, 1 library) and "
                      "JetBrains annotations (`JetBrains/java-annotations@23.0.0`, 1 library) have no NOTICE file", sentence)
        self.assertIn("Whether the source of the 3 other `androidx.*` libraries, "
                      "`org.jetbrains.kotlin:kotlin-stdlib-jdk7:1.8.20` and `org.jetbrains:annotations:13.0` has a "
                      "NOTICE file to pass on is not checked yet.", sentence)
        none = gn.apache_notice_sentence(["androidx.core:core:1.12.0", "androidx.appcompat:appcompat:1.2.0"])
        self.assertNotIn("source repositories of", none)
        self.assertIn("the 2 `androidx.*` libraries has", none)
        everything = gn.apache_notice_sentence(["org.jspecify:jspecify:1.0.0"])
        self.assertNotIn("not checked yet", everything)

    def test_apache_notice_sources_androidx_folders(self):
        # A non-atomic group's entry names its modules: annotation-experimental at 1.8.1 stays
        # unchecked, and counts only at 1.4.0, under its own commit; annotation-jvm counts with
        # annotation (its JVM target). Lifecycle names the 7 modules the build uses, so
        # lifecycle-compiler (whose NOTICE lists javapoet) stays unchecked; the buildSrc-era entries
        # name one module each (so a made-up autofill-ktx, biometric-ktx or resourceinspection-processor
        # stays unchecked, as does swiperefreshlayout at 1.0.0). Concurrent, VectorDrawable and
        # VersionedParcelable name the projects settings.gradle gives their folders, so
        # concurrent-futures-ktx, vectordrawable-seekable, versionedparcelable-annotation and the
        # older versions stay unchecked.
        coords = ["androidx.annotation:annotation:1.8.1", "androidx.annotation:annotation-jvm:1.8.1",
                  "androidx.annotation:annotation-experimental:1.8.1",
                  "androidx.annotation:annotation-experimental:1.4.0", "androidx.arch.core:core-common:2.2.0",
                  "androidx.arch.core:core-runtime:2.1.0", "androidx.tracing:tracing-ktx:1.2.0",
                  "androidx.lifecycle:lifecycle-common:2.6.2", "androidx.lifecycle:lifecycle-livedata-core:2.6.2",
                  "androidx.lifecycle:lifecycle-compiler:2.6.2", "androidx.lifecycle:lifecycle-runtime:2.6.1",
                  "androidx.collection:collection:1.2.0", "androidx.collection:collection-ktx:1.2.0",
                  "androidx.startup:startup-runtime:1.1.1", "androidx.startup:startup-runtime:1.1.0",
                  "androidx.autofill:autofill:1.1.0", "androidx.autofill:autofill:1.0.0",
                  "androidx.autofill:autofill-ktx:1.1.0",
                  "androidx.biometric:biometric:1.1.0", "androidx.biometric:biometric-ktx:1.1.0",
                  "androidx.resourceinspection:resourceinspection-annotation:1.0.1",
                  "androidx.resourceinspection:resourceinspection-processor:1.0.1",
                  "androidx.swiperefreshlayout:swiperefreshlayout:1.1.0",
                  "androidx.swiperefreshlayout:swiperefreshlayout:1.0.0",
                  "androidx.concurrent:concurrent-futures:1.1.0", "androidx.concurrent:concurrent-futures:1.0.0",
                  "androidx.concurrent:concurrent-futures-ktx:1.1.0",
                  "androidx.vectordrawable:vectordrawable:1.1.0",
                  "androidx.vectordrawable:vectordrawable-animated:1.1.0",
                  "androidx.vectordrawable:vectordrawable-seekable:1.1.0",
                  "androidx.vectordrawable:vectordrawable:1.0.0",
                  "androidx.versionedparcelable:versionedparcelable:1.1.1",
                  "androidx.versionedparcelable:versionedparcelable:1.0.0",
                  "androidx.versionedparcelable:versionedparcelable-annotation:1.1.1",
                  "com.google.guava:failureaccess:1.0.2", "com.google.guava:failureaccess:1.0.1"]
        checked, unchecked = gn.apache_notice_sources(coords)
        self.assertEqual([(s["project"], s["source"].rsplit("@", 1)[1][:7], c) for s, c in checked],
                         [("Annotation", "1c31837", ["androidx.annotation:annotation-jvm:1.8.1",
                                                     "androidx.annotation:annotation:1.8.1"]),
                          ("Annotation", "d25969e", ["androidx.annotation:annotation-experimental:1.4.0"]),
                          ("Arch Core", "d00300b", ["androidx.arch.core:core-common:2.2.0"]),
                          ("Tracing", "5387502", ["androidx.tracing:tracing-ktx:1.2.0"]),
                          ("Lifecycle", "7be61b1", ["androidx.lifecycle:lifecycle-common:2.6.2",
                                                    "androidx.lifecycle:lifecycle-livedata-core:2.6.2"]),
                          ("Collection", "271a55f", ["androidx.collection:collection:1.2.0"]),
                          ("Startup", "8337e0c", ["androidx.startup:startup-runtime:1.1.1"]),
                          ("Autofill", "7ef7019", ["androidx.autofill:autofill:1.1.0"]),
                          ("Biometric", "c70e4a9", ["androidx.biometric:biometric:1.1.0"]),
                          ("ResourceInspection", "8ae9405",
                           ["androidx.resourceinspection:resourceinspection-annotation:1.0.1"]),
                          ("SwipeRefreshLayout", "6b97b14", ["androidx.swiperefreshlayout:swiperefreshlayout:1.1.0"]),
                          ("Concurrent", "a14b33c", ["androidx.concurrent:concurrent-futures:1.1.0"]),
                          ("VectorDrawable", "7e80730", ["androidx.vectordrawable:vectordrawable-animated:1.1.0",
                                                         "androidx.vectordrawable:vectordrawable:1.1.0"]),
                          ("VersionedParcelable", "9fd2788",
                           ["androidx.versionedparcelable:versionedparcelable:1.1.1"]),
                          ("Guava failureaccess", "failure", ["com.google.guava:failureaccess:1.0.2"])])
        self.assertEqual(unchecked, ["androidx.annotation:annotation-experimental:1.8.1",
                                     "androidx.arch.core:core-runtime:2.1.0",
                                     "androidx.autofill:autofill-ktx:1.1.0",
                                     "androidx.autofill:autofill:1.0.0",
                                     "androidx.biometric:biometric-ktx:1.1.0",
                                     "androidx.collection:collection-ktx:1.2.0",
                                     "androidx.concurrent:concurrent-futures-ktx:1.1.0",
                                     "androidx.concurrent:concurrent-futures:1.0.0",
                                     "androidx.lifecycle:lifecycle-compiler:2.6.2",
                                     "androidx.lifecycle:lifecycle-runtime:2.6.1",
                                     "androidx.resourceinspection:resourceinspection-processor:1.0.1",
                                     "androidx.startup:startup-runtime:1.1.0",
                                     "androidx.swiperefreshlayout:swiperefreshlayout:1.0.0",
                                     "androidx.vectordrawable:vectordrawable-seekable:1.1.0",
                                     "androidx.vectordrawable:vectordrawable:1.0.0",
                                     "androidx.versionedparcelable:versionedparcelable-annotation:1.1.1",
                                     "androidx.versionedparcelable:versionedparcelable:1.0.0",
                                     "com.google.guava:failureaccess:1.0.1"])

    def test_apache_notice_sources_androidx_1_0_0(self):
        # The 1.0.0 entry names fourteen modules (legacy-support-core-ui's NOTICES.md is a change log):
        # coordinatorlayout (its own 1.1.0-alpha01 constant at that commit) stays unchecked, as do
        # other versions and made-up modules of counted groups. Its note is in the sentence.
        counted = ["androidx.asynclayoutinflater:asynclayoutinflater:1.0.0", "androidx.cursoradapter:cursoradapter:1.0.0",
                   "androidx.customview:customview:1.0.0", "androidx.drawerlayout:drawerlayout:1.0.0",
                   "androidx.interpolator:interpolator:1.0.0", "androidx.legacy:legacy-support-core-ui:1.0.0",
                   "androidx.legacy:legacy-support-core-utils:1.0.0",
                   "androidx.legacy:legacy-support-v4:1.0.0", "androidx.loader:loader:1.0.0",
                   "androidx.localbroadcastmanager:localbroadcastmanager:1.0.0", "androidx.media:media:1.0.0",
                   "androidx.print:print:1.0.0", "androidx.slidingpanelayout:slidingpanelayout:1.0.0",
                   "androidx.viewpager:viewpager:1.0.0"]
        left = ["androidx.coordinatorlayout:coordinatorlayout:1.0.0", "androidx.customview:customview:1.1.0",
                "androidx.legacy:legacy-support-core:1.0.0", "androidx.media:media-widget:1.0.0",
                "androidx.media:media:1.0.1"]
        checked, unchecked = gn.apache_notice_sources(counted + left)
        self.assertEqual([(s["project"], c) for s, c in checked], [("AndroidX 1.0.0", sorted(counted))])
        self.assertEqual(unchecked, sorted(left))
        sentence = gn.apache_notice_sentence(counted + left)
        self.assertIn("AndroidX 1.0.0 (`androidx/androidx@50a39caa72955aae0c75225fd9805ab537cbf049`, the commit "
                      "that set the 1.0.0 versions, not the release build commit, 14 libraries) have no NOTICE", sentence)
        self.assertIn("Whether the source of the 5 other `androidx.*` libraries has", sentence)

    def test_pending_library_listed(self):
        tree = LIB_TREE.replace("+--- androidx.core", "+--- com.example.wait:lib:1.0.0\n+--- androidx.core")
        files = licence_files(tree, (*LIB_WITHOUT, "com.example.wait:lib:1.0.0"), no_archive=LIB_NO_ARCHIVE)
        with mock.patch.object(gn, "ANDROID_TEXTS_PENDING", ["com.example.wait:"]), \
                mock.patch.dict(gn.MAVEN_GROUP_LICENSES, {"com.example.wait": "MIT"}):
            out = gn.render(self.root(files, tree=tree))
        para = next(ln for ln in out.splitlines() if ln.startswith("The LICENSE and NOTICE files shipped"))
        self.assertIn("7 libraries ship no licence file of their own", para)
        self.assertIn("Not included yet: the texts of `com.example.wait:lib:1.0.0`.", para)

    def test_a_rule_with_further_files(self):
        tree = LIB_TREE.replace("+--- androidx.core", "+--- com.parse.bolts:bolts-tasks:1.4.0\n+--- androidx.core")
        files = licence_files(tree, (*LIB_WITHOUT, "com.parse.bolts:bolts-tasks:1.4.0"), no_archive=LIB_NO_ARCHIVE)
        out = gn.render(self.root(files, tree=tree))
        para = next(ln for ln in out.splitlines() if ln.startswith("The LICENSE and NOTICE files shipped"))
        self.assertIn("Bolts-Android's `LICENSE` and `PATENTS` (entries `BoltsFramework/Bolts-Android@1.4.0/LICENSE` "
                      "and `BoltsFramework/Bolts-Android@1.4.0/PATENTS` in `docs/notices/static-licence-texts.txt`) "
                      "for `com.parse.bolts:bolts-tasks:1.4.0`", para)
        patents = "BoltsFramework/Bolts-Android@1.4.0/PATENTS"
        cases = {
            "PATENTS missing": (library_texts(drop=(patents,)), f"has no text for {patents}"),
            "PATENTS not fetched": (library_texts({patents: ("1.4.0", "(not fetched: HTTP 503)")}),
                                    f"has no text for {patents}"),
            "PATENTS at another version": (library_texts({patents: ("1.3.0", "Additional Grant of Patent Rights "
                                                         "Version 2\nthe Bolts software distributed by Facebook")}),
                                           f"{patents} is for version 1.3.0, com.parse.bolts:bolts-tasks:1.4.0"),
            "PATENTS grant gone": (library_texts({patents: ("1.4.0", "Additional Grant of Patent Rights Version 2")}),
                                   "no longer says 'the Bolts software distributed by Facebook'"),
        }
        for name, (texts, msg) in cases.items():
            with self.subTest(name):
                self.assertIn(msg, self.error(self.root(files, tree=tree, texts=texts)))

    def test_no_libraries_without_files_no_sentence(self):
        out = gn.render(self.root(android_texts=licence_files(LIB_TREE)))
        para = next(ln for ln in out.splitlines() if ln.startswith("The LICENSE and NOTICE files shipped"))
        self.assertNotIn("ship no licence file", para)
        self.assertNotIn("Not included yet", para)

    def test_library_without_a_text_is_an_error(self):
        tree = LIB_TREE.replace("+--- androidx.core", "+--- com.facebook.react:new-thing:0.81.5\n+--- androidx.core")
        files = licence_files(tree, (*LIB_WITHOUT, "com.facebook.react:new-thing:0.81.5"), no_archive=LIB_NO_ARCHIVE)
        err = self.error(self.root(files, tree=tree))
        self.assertIn("com.facebook.react:new-thing:0.81.5 (MIT) ships no licence file and has no text", err)

    def test_pending_library_with_a_text_is_an_error(self):
        with mock.patch.object(gn, "ANDROID_TEXTS_PENDING", [*gn.ANDROID_TEXTS_PENDING, "androidx.core:"]):
            err = self.error(self.root())
        self.assertIn("androidx.core:core:1.13.1 is in ANDROID_TEXTS_PENDING but has a text", err)

    def test_licence_files_must_match_the_tree(self):
        good = licence_files(LIB_TREE, LIB_WITHOUT, no_archive=LIB_NO_ARCHIVE)
        cases = {
            "listed, not in the tree": (good.replace("  - androidx.core:core:1.13.1",
                                                     "  - androidx.core:core:1.13.1\n  - a.b:c:1")
                                        .replace("in the archive: 5", "in the archive: 6"),
                                        "lists a.b:c:1, which docs/notices/android-runtime-classpath.txt doesn't have"),
            "tree library missing": (good.replace("  - androidx.core:core:1.13.1\n", "")
                                     .replace("in the archive: 5", "in the archive: 4"), "doesn't have androidx.core"),
            "count wrong": (good.replace("in the archive: 5", "in the archive: 6"), "a list says 6 libraries and has 5"),
            "no-archive count wrong": (good.replace("without an archive: 1", "without an archive: 2"),
                                       "a list says 2 libraries and has 1"),
        }
        for name, (files, msg) in cases.items():
            with self.subTest(name):
                self.assertIn(msg, self.error(self.root(files)))
        root = self.root()
        (root / gn.ANDROID_TEXTS).unlink()
        self.assertIn("android-licence-files.txt is missing", self.error(root))

    def test_texts_are_checked(self):
        apache = gn.ANDROID_LIBRARY_TEXTS[-1]
        cases = {
            "Fresco text at another version": (library_texts({"facebook/fresco@v3.6.0/LICENSE": ("3.5.0", "MIT License\n"
                                               "Copyright (c) Meta Platforms, Inc. and affiliates.")}), RN_LICENSE,
                                               "is for version 3.5.0"),
            "Fresco copyright line gone": (library_texts({"facebook/fresco@v3.6.0/LICENSE": ("3.6.0", "MIT License")}),
                                           RN_LICENSE, "no longer says 'Copyright (c) Meta Platforms"),
            "Apache text cut short": (library_texts({apache["text"]: ("1.4.1", "\n".join(apache["markers"][:2]))}),
                                      RN_LICENSE, "no longer says 'END OF TERMS AND CONDITIONS'"),
            "Apache text not fetched": (library_texts({apache["text"]: ("1.4.1", "(not fetched: HTTP 404)")}),
                                        RN_LICENSE, "has no text for androidx/media@1.4.1/LICENSE"),
            "Bouncy Castle text missing": (library_texts(drop=("bcgit/bc-java@r1rv79/LICENSE.md",)), RN_LICENSE,
                                           "has no text for bcgit/bc-java@r1rv79/LICENSE.md"),
            "React Native text at another version": (None, RN_LICENSE.replace("0.81.5", "0.82.0"),
                                                     "npm-licence-texts.txt has no text for react-native 0.81.5"),
            "React Native copyright gone": (None, RN_LICENSE.replace("Copyright", "(c)"), "no longer says"),
        }
        for name, (texts, npm, msg) in cases.items():
            with self.subTest(name):
                self.assertIn(msg, self.error(self.root(texts=texts, npm=npm)))
        self.assertIn("npm-licence-texts.txt is missing; it holds React Native's", self.error(self.root(npm=None)))
        root = self.root()
        (root / gn.STATIC_TEXTS).unlink()
        self.assertIn("static-licence-texts.txt is missing; it holds", self.error(root))

    def test_library_version_must_match_its_text(self):
        tree = LIB_TREE.replace("fresco:fresco:3.6.0", "fresco:fresco:3.7.0")
        without = tuple(c.replace("3.6.0", "3.7.0") for c in LIB_WITHOUT)
        err = self.error(self.root(licence_files(tree, without, no_archive=LIB_NO_ARCHIVE), tree=tree))
        self.assertIn("facebook/fresco@v3.6.0/LICENSE is for version 3.6.0, "
                      "com.facebook.fresco:fresco:3.7.0 in ANDROID_LIBRARY_TEXTS", err)

    def test_expo_modules_sharing_a_commit_share_its_entry(self):
        tree = LIB_TREE.replace("+--- androidx.core", "".join(f"+--- {c}\n" for c in EXPO_SHARED) + "+--- androidx.core")
        files = licence_files(tree, (*LIB_WITHOUT, *EXPO_SHARED), no_archive=LIB_NO_ARCHIVE)
        out = gn.render(self.root(files, tree=tree))
        para = next(ln for ln in out.splitlines() if ln.startswith("The LICENSE and NOTICE files shipped"))
        key = "expo/expo@172a69f5f70c1d0e043e1532f924de97210cabc3/LICENSE"
        for c in EXPO_SHARED[:3]:
            self.assertIn(f"(entry `{key}` in `docs/notices/static-licence-texts.txt`) for `{c}`", para)
        self.assertIn("Hermes's `LICENSE` (entry `facebook/hermes@e0fc67142ec0763c6b6153ca2bf96df815539782/LICENSE` "
                      "in `docs/notices/static-licence-texts.txt`) for `com.facebook.react:hermes-android:0.81.5`", para)
        moved_tree = tree.replace("securestore:15.0.8", "securestore:15.0.9")
        moved = licence_files(moved_tree, tuple(c.replace("securestore:15.0.8", "securestore:15.0.9")
                                                for c in (*LIB_WITHOUT, *EXPO_SHARED)), no_archive=LIB_NO_ARCHIVE)
        self.assertIn(f"{key} is for version 14.0.8 15.0.8 15.0.8, host.exp.exponent:expo.modules.securestore:15.0.9",
                      self.error(self.root(moved, tree=moved_tree)))
        hermes = tree.replace("hermes-android:0.81.5", "hermes-android:0.81.6")
        hermes_files = licence_files(hermes, tuple(c.replace("hermes-android:0.81.5", "hermes-android:0.81.6")
                                                   for c in (*LIB_WITHOUT, *EXPO_SHARED)), no_archive=LIB_NO_ARCHIVE)
        self.assertIn("is for version 0.81.5, com.facebook.react:hermes-android:0.81.6",
                      self.error(self.root(hermes_files, tree=hermes)))
        not_fetched = library_texts().replace("===== Expo's `LICENSE` at expo-keep-awake's commit 15.0.8: " + key + "\n",
                                              "===== x 15.0.8: " + key + "\n(not fetched: HTTP 503)\n")
        self.assertIn("listed twice with different texts", self.error(self.root(files, tree=tree, texts=not_fetched)))

    def test_committed_tables_match_the_repo(self):
        android = gn.android_libraries(REPO)
        covered, pending, embedded = gn.android_library_texts(REPO, android)
        for p in gn.ANDROID_TEXTS_PENDING:
            self.assertTrue(any(c.startswith(p) for c in pending), f"ANDROID_TEXTS_PENDING {p} matches nothing")
        self.assertEqual(len(covered), len(gn.ANDROID_LIBRARY_TEXTS), "a rule of ANDROID_LIBRARY_TEXTS covers nothing")
        self.assertEqual(embedded, ["com.squareup.okhttp3:okhttp:4.9.2"])
        self.assertIn("com.squareup.okhttp3:okhttp:4.9.2", dict((r["name"], c) for r, c in covered)["the Apache License 2.0"])
        n = sum(len(c) for _, c in covered) + len(pending)
        self.assertEqual(n, len(gn.libraries_without_files((REPO / gn.ANDROID_TEXTS).read_text(encoding="utf-8"))) + 1)
        apache = dict((r["name"], c) for r, c in covered)["the Apache License 2.0"]
        checked, _ = gn.apache_notice_sources(apache)
        self.assertEqual(len(checked), len(gn.APACHE_NOTICE_SOURCES), "an APACHE_NOTICE_SOURCES entry covers nothing")
        ci = (REPO / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
        for s in gn.APACHE_NOTICE_SOURCES:
            probe = s.get("probe", s["source"])
            self.assertRegex(ci, r"(?<![\w/.-])" + re.escape(probe) + r"(?![\w.-])",
                             f"{probe} is not probed by the CI notices step")


if __name__ == "__main__":
    unittest.main()

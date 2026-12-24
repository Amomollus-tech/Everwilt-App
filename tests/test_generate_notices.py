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


def make_root(tmp: Path, packages: dict, gradle: dict | None = None, sqlcipher: bool = True) -> Path:
    (tmp / "package-lock.json").write_text(json.dumps({"lockfileVersion": 3, "packages": packages}))
    plugins = [["expo-sqlite", {"useSQLCipher": sqlcipher}], "expo-font"]
    (tmp / "app.json").write_text(json.dumps({"expo": {"plugins": plugins}}))
    for module, text in (gradle or {}).items():
        d = tmp / "modules" / module / "android"
        d.mkdir(parents=True)
        (d / "build.gradle").write_text(text)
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

    def test_texts_needs_node_modules(self):
        root = make_root(self.tmp, BASE)
        rc, err = run(root, "--texts", str(self.tmp / "t.txt"))
        self.assertEqual(rc, 2)
        self.assertIn("node_modules", err)


if __name__ == "__main__":
    unittest.main()

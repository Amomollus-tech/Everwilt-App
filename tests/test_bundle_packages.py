"""Tests for scripts/bundle_packages.py (standard library only)."""

import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("bundle_packages", REPO / "scripts" / "bundle_packages.py")
bp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bp)

LOCK = {
    "lockfileVersion": 3,
    "packages": {
        "": {"name": "everwilt-app"},
        "node_modules/react": {"version": "19.1.0"},
        "node_modules/react-native": {"version": "0.81.5"},
        "node_modules/@noble/hashes": {"version": "1.8.0"},
        "node_modules/expo/node_modules/@expo/config": {"version": "12.0.1"},
        "node_modules/@expo/config": {"version": "11.0.0"},
        "node_modules/expo-modules-core/node_modules/invariant": {"version": "2.2.4"},
        "node_modules/invariant": {"version": "2.2.4"},
        "node_modules/aliased": {"name": "real-name", "version": "3.0.0"},
        "node_modules/typescript": {"version": "5.9.2", "dev": True},
        "node_modules/noversion": {},
    },
}


class PackageKey(unittest.TestCase):
    def test_absolute_relative_scoped_and_nested(self):
        self.assertEqual(bp.package_key("/home/runner/work/E/E/node_modules/react/index.js"),
                         "node_modules/react")
        self.assertEqual(bp.package_key("node_modules/@noble/hashes/esm/sha2.js"), "node_modules/@noble/hashes")
        self.assertEqual(bp.package_key("./node_modules/expo/node_modules/@expo/config/build/x.js"),
                         "node_modules/expo/node_modules/@expo/config")
        self.assertEqual(bp.package_key("C:\\w\\node_modules\\react\\cjs\\react.js"), "node_modules/react")

    def test_app_and_virtual_modules_have_no_package(self):
        for s in ["/home/runner/work/E/E/src/App.tsx", "__prelude__", "\u0000polyfill:external-require",
                  "node_modules", "node_modules/@scope"]:
            self.assertIsNone(bp.package_key(s), s)

    def test_a_folder_named_like_a_package_after_the_last_segment_is_a_file_path(self):
        # node_modules/a/lib/node_modules_helper.js: only exact "node_modules" segments count.
        self.assertEqual(bp.package_key("node_modules/a/lib/node_modules_helper.js"), "node_modules/a")
        # A node_modules folder inside a package's own files, not directly after the package, still nests.
        self.assertEqual(bp.package_key("node_modules/a/node_modules/b/c.js"), "node_modules/a/node_modules/b")

    def test_a_node_modules_folder_not_directly_after_a_package_is_its_own_files(self):
        self.assertEqual(bp.package_key("node_modules/a/vendor/node_modules/b/x.js"), "node_modules/a")
        self.assertEqual(bp.package_key("/w/node_modules/@s/a/dist/node_modules/b/x.js"), "node_modules/@s/a")

    def test_query_and_fragment_are_not_part_of_the_path(self):
        self.assertEqual(bp.package_key("/w/node_modules/expo-router/build?ctx=abc123"), "node_modules/expo-router")
        self.assertEqual(bp.package_key("/w/node_modules/expo-router?ctx=abc"), "node_modules/expo-router")
        self.assertEqual(bp.package_key("node_modules/@s/a?x=1/node_modules/b"), "node_modules/@s/a")
        self.assertEqual(bp.package_key("node_modules/react/index.js#L3"), "node_modules/react")
        self.assertEqual(bp.package_key("node_modules/react#L3"), "node_modules/react")
        self.assertIsNone(bp.package_key("/w/src/app?ctx=1/node_modules/a/x.js"))


class MapSources(unittest.TestCase):
    def test_plain_with_source_root_and_sections(self):
        self.assertEqual(bp.map_sources({"version": 3, "sources": ["a.js"], "sourceRoot": "/r/"}), ["/r/a.js"])
        indexed = {"version": 3, "sections": [
            {"offset": {"line": 0, "column": 0}, "map": {"version": 3, "sources": ["x.js"]}},
            {"offset": {"line": 9, "column": 0}, "map": {"version": 3, "sources": ["y.js"]}}]}
        self.assertEqual(bp.map_sources(indexed), ["x.js", "y.js"])

    def test_rejects_other_versions_and_bad_shapes(self):
        for bad in [{"version": 2, "sources": []}, {"version": 3}, {"version": 3, "sources": [1]},
                    {"version": 3, "sections": [{"url": "a.map"}]}, [], {"version": 3, "sources": [], "sourceRoot": 1}]:
            with self.assertRaises(bp.BundleError, msg=repr(bad)):
                bp.map_sources(bad)


class BundlePackages(unittest.TestCase):
    def test_one_line_per_package_version_sorted(self):
        sources = ["node_modules/react/index.js", "node_modules/react/cjs/react.production.js",
                   "node_modules/react-native/Libraries/Core/InitializeCore.js",
                   "node_modules/expo/node_modules/@expo/config/a.js", "node_modules/@expo/config/b.js",
                   "node_modules/expo-modules-core/node_modules/invariant/i.js", "node_modules/invariant/i.js",
                   "node_modules/aliased/x.js", "node_modules/typescript/lib/x.js", "src/App.tsx"]
        self.assertEqual(bp.bundle_packages(sources, LOCK), [
            "@expo/config@11.0.0", "@expo/config@12.0.1", "invariant@2.2.4", "react-native@0.81.5",
            "react@19.1.0", "real-name@3.0.0", "typescript@5.9.2 (dev)"])

    def test_package_missing_from_the_lockfile_or_without_version(self):
        with self.assertRaises(bp.MissingPackages) as cm:
            bp.bundle_packages(["node_modules/ghost/a.js", "node_modules/noversion/a.js",
                                "node_modules/react/a.js"], LOCK)
        self.assertEqual(cm.exception.args[0], ["node_modules/ghost", "node_modules/noversion"])

    def test_old_lockfile_rejected(self):
        with self.assertRaises(bp.BundleError):
            bp.bundle_packages([], {"lockfileVersion": 1})


class Main(unittest.TestCase):
    def run_main(self, maps, lock=LOCK):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            args = []
            for i, m in enumerate(maps):
                p = d / f"{i}.map"
                p.write_text(m if isinstance(m, str) else json.dumps(m), encoding="utf-8")
                args += ["--map", str(p)]
            (d / "lock.json").write_text(json.dumps(lock), encoding="utf-8")
            out = d / "out.txt"
            err = io.StringIO()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
                code = bp.main(args + ["--lock", str(d / "lock.json"), "--out", str(out)])
            return code, (out.read_text(encoding="utf-8") if out.exists() else None), err.getvalue()

    def test_writes_header_and_lines_from_every_map(self):
        code, text, _ = self.run_main([{"version": 3, "sources": ["node_modules/react/a.js"]},
                                       {"version": 3, "sources": ["node_modules/invariant/a.js", "src/x.ts"]}])
        self.assertEqual(code, 0)
        self.assertEqual(text, "\n".join(bp.HEADER + ["invariant@2.2.4", "react@19.1.0"]) + "\n")

    def test_exit_codes(self):
        code, text, err = self.run_main([{"version": 3, "sources": ["node_modules/ghost/a.js"]}])
        self.assertEqual((code, text), (1, None))
        self.assertIn("node_modules/ghost is not in package-lock.json", err)
        self.assertEqual(self.run_main([{"version": 3, "sources": ["src/App.tsx"]}])[:2], (2, None))
        self.assertEqual(self.run_main(["{not json"])[:2], (2, None))
        self.assertEqual(self.run_main([{"version": 2, "sources": []}])[:2], (2, None))


if __name__ == "__main__":
    unittest.main()

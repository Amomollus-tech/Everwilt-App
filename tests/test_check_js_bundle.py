"""Tests for scripts/check_js_bundle.sh, the CI gate on the JS bundle's packages.

Runs the real script with bash in a temp folder, against stub source maps and a stub
package-lock.json. Standard library only.
"""

import base64
import gzip
import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "scripts" / "check_js_bundle.sh"

LOCK = {
    "lockfileVersion": 3,
    "packages": {
        "": {"name": "everwilt-app"},
        "node_modules/react": {"version": "19.1.0"},
        "node_modules/@noble/hashes": {"version": "1.8.0"},
    },
}
HEADER = (
    "# npm packages whose code is in the Android JS bundle (scripts/bundle_packages.py).\n"
    "# From the release build's source map; one line per package, sorted.\n"
)
LIST = HEADER + "@noble/hashes@1.8.0\nreact@19.1.0\n"


def source_map(*sources: str) -> str:
    return json.dumps({"version": 3, "sources": list(sources), "mappings": ""})


class CheckJsBundle(unittest.TestCase):
    def setUp(self):
        # Called again inside subtests for a fresh tree; each one is removed at the end.
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.lock = self.dir / "package-lock.json"
        self.lock.write_text(json.dumps(LOCK))
        both = source_map("/w/src/App.tsx", "/w/node_modules/react/index.js", "/w/node_modules/@noble/hashes/sha2.js")
        self.composed = self.dir / "composed.map"
        self.packager = self.dir / "packager.map"
        self.composed.write_text(both)
        self.packager.write_text(both)
        self.committed = self.dir / "committed.txt"
        self.committed.write_text(LIST)

    def run_check(self, *args: Path | str):
        argv = args or (self.composed, self.packager, self.lock, self.committed)
        r = subprocess.run(["bash", str(SCRIPT), *map(str, argv)], cwd=self.dir,
                           capture_output=True, text=True, timeout=30)
        return r.returncode, r.stdout + r.stderr

    def test_matching_list_passes_and_is_written(self):
        code, out = self.run_check()
        self.assertEqual(code, 0, out)
        self.assertIn("matches the build", out)
        self.assertIn("the composed and packager maps name the same packages", out)
        self.assertEqual((self.dir / "js-bundle-packages.txt").read_text(), LIST)
        self.assertNotIn("::error::", out)

    def test_stale_or_missing_committed_list_fails_and_prints_it(self):
        for committed in ["stale", "missing"]:
            with self.subTest(committed=committed):
                if committed == "stale":
                    self.committed.write_text(HEADER + "react@19.1.0\n")
                else:
                    self.committed.unlink(missing_ok=True)
                code, out = self.run_check()
                self.assertEqual(code, 1, out)
                self.assertIn("::error::", out)
                b64 = out.split("JS_BUNDLE_PACKAGES_B64_BEGIN\n", 1)[1].split("\n", 1)[0]
                self.assertEqual(gzip.decompress(base64.b64decode(b64)).decode(), LIST)
                self.assertIn("JS_BUNDLE_PACKAGES_SHA256 " + hashlib.sha256(LIST.encode()).hexdigest(), out)

    def test_maps_naming_different_packages_fail(self):
        self.packager.write_text(source_map("/w/node_modules/react/index.js"))
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn("name different packages", out)

    def test_missing_or_empty_map_fails(self):
        for which in ["composed", "packager"]:
            for state in ["missing", "empty"]:
                with self.subTest(which=which, state=state):
                    self.setUp()
                    f = self.composed if which == "composed" else self.packager
                    if state == "missing":
                        f.unlink()
                    else:
                        f.write_text("")
                    code, out = self.run_check()
                    self.assertEqual(code, 1, out)
                    self.assertIn("::error::no source map", out)

    def test_bundle_packages_failure_fails(self):
        cases = {
            "package missing from the lockfile": source_map("/w/node_modules/left-pad/index.js"),
            "not a source map": "{\"version\": 2}",
            "names no package": source_map("/w/src/App.tsx"),
        }
        for name, body in cases.items():
            for which in ["composed", "packager"]:
                with self.subTest(case=name, which=which):
                    self.setUp()
                    (self.composed if which == "composed" else self.packager).write_text(body)
                    code, out = self.run_check()
                    self.assertEqual(code, 1, out)
                    self.assertIn("::error::bundle_packages.py failed", out)

    def test_wrong_argument_count_fails(self):
        code, out = self.run_check(self.composed, self.packager, self.lock)
        self.assertEqual(code, 1, out)
        self.assertIn("usage", out)


if __name__ == "__main__":
    unittest.main()

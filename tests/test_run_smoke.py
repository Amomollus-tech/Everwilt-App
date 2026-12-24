"""Unit tests for the smoke-script guard in scripts/run_smoke.sh.

Copies the real run_smoke.sh into a temp directory next to a stub emulator_smoke.py,
then invokes it with bash and checks the exit code. Standard library only.
"""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The real script lives one level up from tests/ in the repo; for this isolated
# runner we place a copy next to the test or load it from the prepared location.
SCRIPT_SRC = HERE / "run_smoke.sh"  # expect it to be placed alongside for the run


class TestRunSmoke(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        # Copy the real guard script
        dest = self.dir / "run_smoke.sh"
        shutil.copy(SCRIPT_SRC, dest)
        dest.chmod(0o755)
        self.stub = self.dir / "emulator_smoke.py"
        self.script = dest

    def tearDown(self):
        self.tmp.cleanup()

    def _write_stub(self, body: str):
        self.stub.write_text("#!/usr/bin/env python3\n" + body)

    def _run(self, *args):
        # Invoke the guard; it looks for emulator_smoke.py next to itself.
        r = subprocess.run(
            ["bash", str(self.script), *args],
            cwd=self.dir,
            capture_output=True,
            text=True,
            timeout=10,
        )
        return r.returncode, r.stdout, r.stderr

    def test_comment_only_stub(self):
        self._write_stub("# just a comment\n")
        code, out, err = self._run()
        self.assertEqual(code, 1, msg=f"stdout={out!r} stderr={err!r}")

    def test_stub_exits_3(self):
        self._write_stub("import sys\nsys.exit(3)\n")
        code, _, _ = self._run()
        self.assertEqual(code, 3)

    def test_marker_then_exit_2(self):
        self._write_stub(
            "print('EMULATOR SMOKE TEST PASSED')\nimport sys\nsys.exit(2)\n"
        )
        code, _, _ = self._run()
        self.assertEqual(code, 2)

    def test_marker_and_exit_0(self):
        self._write_stub("print('EMULATOR SMOKE TEST PASSED')\n")
        code, _, _ = self._run()
        self.assertEqual(code, 0)

    def test_marker_not_on_own_line(self):
        self._write_stub("print('x EMULATOR SMOKE TEST PASSED')\n")
        code, _, _ = self._run()
        self.assertEqual(code, 1)

    def test_arguments_passed_unchanged(self):
        # Stub prints its argv so we can verify.
        self._write_stub(
            "import sys\nprint('ARGS:', repr(sys.argv[1:]))\nprint('EMULATOR SMOKE TEST PASSED')\n"
        )
        code, out, _ = self._run("with space", "")
        self.assertEqual(code, 0)
        self.assertIn("ARGS: ['with space', '']", out)


if __name__ == "__main__":
    unittest.main()

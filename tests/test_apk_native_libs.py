"""Tests for scripts/apk_native_libs.py (standard library; real ELF files when gcc is present)."""

import contextlib
import importlib.util
import io
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("apk_native_libs", REPO / "scripts" / "apk_native_libs.py")
anl = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(anl)

READELF_SAMPLE = """
Dynamic section at offset 0x2de0 contains 26 entries:
  Tag        Type                         Name/Value
 0x0000000000000001 (NEEDED)             Shared library: [libcrypto.so]
 0x0000000000000001 (NEEDED)             Shared library: [libc++_shared.so]
 0x0000000000000001 (NEEDED)             Shared library: [liblog.so]
 0x0000000000000001 (NEEDED)             Shared library: [libcrypto.so]
 0x000000000000000e (SONAME)             Library soname: [libexpo-sqlite.so]
"""

HAVE_TOOLS = shutil.which("gcc") is not None and shutil.which("readelf") is not None


def build_libs(tmp: Path) -> dict:
    """libdep.so (needs only libc) and libmain.so (needs libdep.so), compiled for this machine."""
    (tmp / "dep.c").write_text("int dep(void) { return 1; }\n")
    (tmp / "main.c").write_text("int dep(void);\nint run(void) { return dep(); }\n")
    subprocess.run(["gcc", "-shared", "-fPIC", "-o", str(tmp / "libdep.so"), str(tmp / "dep.c")], check=True)
    subprocess.run(["gcc", "-shared", "-fPIC", "-nostdlib", "-o", str(tmp / "libalone.so"), str(tmp / "dep.c")],
                   check=True)
    subprocess.run(["gcc", "-shared", "-fPIC", "-o", str(tmp / "libmain.so"), str(tmp / "main.c"),
                    "-L", str(tmp), "-ldep"], check=True)
    return {n: (tmp / n).read_bytes() for n in ("libdep.so", "libmain.so", "libalone.so")}


def write_apk(path: Path, files: dict) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)


class ApkNativeLibs(unittest.TestCase):
    def test_parse_needed_sorted_unique_soname_ignored(self):
        self.assertEqual(anl.parse_needed(READELF_SAMPLE), ["libc++_shared.so", "libcrypto.so", "liblog.so"])

    def test_parse_needed_order_does_not_follow_the_file(self):
        names = ["libz.so", "liby.so", "libx.so", "libm.so", "libdl.so", "libc.so", "liba.so"]
        text = "".join(f" 0x1 (NEEDED)             Shared library: [{n}]\n" for n in names)
        self.assertEqual(anl.parse_needed(text), sorted(names))

    def test_native_entries_only_lib_abi_so(self):
        names = ["lib/x86_64/libb.so", "lib/arm64-v8a/liba.so", "assets/lib/x86_64/no.so",
                 "lib/x86_64/sub/no.so", "lib/x86_64/no.txt", "lib/no.so", "lib/arm64-v8a/"]
        self.assertEqual([(a, n) for a, n, _ in anl.native_entries(names)],
                         [("arm64-v8a", "liba.so"), ("x86_64", "libb.so")])

    def test_render(self):
        text = anl.render([("x86_64", "liba.so", ["libb.so", "libc.so"]), ("x86_64", "libz.so", [])])
        body = [ln for ln in text.splitlines() if not ln.startswith("#")]
        self.assertEqual(body, ["x86_64/liba.so: libb.so, libc.so", "x86_64/libz.so: (none)"])
        self.assertTrue(text.endswith("\n"))

    @unittest.skipUnless(HAVE_TOOLS, "needs gcc and readelf")
    def test_real_elf_files(self):
        with tempfile.TemporaryDirectory() as t:
            tmp = Path(t)
            libs = build_libs(tmp)
            apk = tmp / "app.apk"
            write_apk(apk, {"AndroidManifest.xml": b"x", "classes.dex": b"x",
                            "lib/x86_64/libmain.so": libs["libmain.so"],
                            "lib/x86_64/libdep.so": libs["libdep.so"],
                            "lib/arm64-v8a/libalone.so": libs["libalone.so"],
                            "assets/libmain.so": libs["libmain.so"]})
            out = tmp / "out.txt"
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(anl.main(["--apk", str(apk), "--out", str(out)]), 0)
            body = [ln for ln in out.read_text().splitlines() if not ln.startswith("#")]
            self.assertEqual(len(body), 3)
            self.assertEqual(body[0], "arm64-v8a/libalone.so: (none)")
            self.assertTrue(body[1].startswith("x86_64/libdep.so: "))
            self.assertNotIn("libdep.so", body[1].split(": ", 1)[1])
            main_needs = body[2].split(": ", 1)[1].split(", ")
            self.assertEqual(body[2].split(": ")[0], "x86_64/libmain.so")
            self.assertIn("libdep.so", main_needs)
            self.assertEqual(main_needs, sorted(main_needs))

    @unittest.skipUnless(HAVE_TOOLS, "needs gcc and readelf")
    def test_same_apk_same_file(self):
        with tempfile.TemporaryDirectory() as t:
            tmp = Path(t)
            libs = build_libs(tmp)
            a, b = tmp / "a.apk", tmp / "b.apk"
            write_apk(a, {"lib/x86_64/libmain.so": libs["libmain.so"], "lib/x86_64/libdep.so": libs["libdep.so"]})
            write_apk(b, {"lib/x86_64/libdep.so": libs["libdep.so"], "lib/x86_64/libmain.so": libs["libmain.so"]})
            self.assertEqual(anl.list_apk(a), anl.list_apk(b))

    @unittest.skipUnless(shutil.which("readelf"), "needs readelf")
    def test_not_an_elf_file_fails(self):
        with tempfile.TemporaryDirectory() as t:
            apk = Path(t) / "app.apk"
            write_apk(apk, {"lib/x86_64/libfake.so": b"not an elf file"})
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                self.assertEqual(anl.main(["--apk", str(apk), "--out", str(Path(t) / "o.txt")]), 2)
            self.assertIn("libfake.so", err.getvalue())
            self.assertFalse((Path(t) / "o.txt").exists())

    def test_no_native_libs_fails(self):
        with tempfile.TemporaryDirectory() as t:
            apk = Path(t) / "app.apk"
            write_apk(apk, {"classes.dex": b"x", "assets/a.so": b"x"})
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(anl.main(["--apk", str(apk), "--out", str(Path(t) / "o.txt")]), 2)

    def test_not_a_zip_fails(self):
        with tempfile.TemporaryDirectory() as t:
            apk = Path(t) / "app.apk"
            apk.write_bytes(b"not a zip")
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(anl.main(["--apk", str(apk), "--out", str(Path(t) / "o.txt")]), 2)

    def test_missing_readelf_fails(self):
        with tempfile.TemporaryDirectory() as t:
            apk = Path(t) / "app.apk"
            write_apk(apk, {"lib/x86_64/liba.so": b"x"})
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(anl.main(["--apk", str(apk), "--out", str(Path(t) / "o.txt"),
                                           "--readelf", str(Path(t) / "no-such-readelf")]), 2)


if __name__ == "__main__":
    unittest.main()

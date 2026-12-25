"""Tests for scripts/so_origins.py (standard library only, no network)."""

import contextlib
import importlib.util
import io
import os
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("so_origins", REPO / "scripts" / "so_origins.py")
so = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(so)

TREE = """releaseRuntimeClasspath - Runtime classpath of '/release'.
+--- com.facebook.fresco:animated-gif:3.6.0
+--- com.facebook.react:react-android:0.81.5
\\--- org.jetbrains.kotlin:kotlin-stdlib:2.1.20
"""

LIBS = """# header
arm64-v8a/libappmodules.so: libc++_shared.so, libc.so
arm64-v8a/libc++_shared.so: libc.so
arm64-v8a/libgifimage.so: libc.so
arm64-v8a/libmystery.so: (none)
arm64-v8a/libnotanaar.so: libc.so
arm64-v8a/libother.so: libc.so
arm64-v8a/libreactnative.so: libc++_shared.so
x86_64/libc++_shared.so: libc.so
x86_64/libgifimage.so: libc.so
x86_64/libreactnative.so: libc++_shared.so
"""


def zip_bytes(files: dict) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


def put_cache(cache: Path, coord: str, name: str, files: dict) -> None:
    g, a, v = coord.split(":")
    d = cache / g / a / v / "0123abcd"
    d.mkdir(parents=True)
    (d / name).write_bytes(zip_bytes(files))


def touch(path: Path, data: str = "x") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data, encoding="utf-8")
    return path


class Fixture:
    """A Gradle cache, a built project under node_modules, an app project and an NDK."""

    def __init__(self, tmp: Path, ndk_in_cache: bool = True):
        self.tmp = tmp
        self.cache = tmp / "cache"
        put_cache(self.cache, "com.facebook.fresco:animated-gif:3.6.0", "animated-gif-3.6.0.aar",
                  {"jni/arm64-v8a/libgifimage.so": "elf", "jni/x86_64/libgifimage.so": "elf",
                   "classes.jar": zip_bytes({"a.class": "x"})})
        put_cache(self.cache, "com.facebook.react:react-android:0.81.5", "react-android-0.81.5-release.aar",
                  {"jni/arm64-v8a/libreactnative.so": "elf", "jni/x86_64/libreactnative.so": "elf",
                   "jni/arm64-v8a/libc++_shared.so": "elf"})
        put_cache(self.cache, "org.jetbrains.kotlin:kotlin-stdlib:2.1.20", "kotlin-stdlib-2.1.20.jar",
                  {"jni/arm64-v8a/libnotanaar.so": "elf"})
        self.ndk = tmp / "sdk" / "ndk" / "27.1.12297006"
        touch(self.ndk / "source.properties", "Pkg.Desc = Android NDK\nPkg.Revision = 27.1.12297006\n")
        for triple in ("aarch64-linux-android", "x86_64-linux-android"):
            touch(self.ndk / "toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib" / triple / "libc++_shared.so")
        self.app = tmp / "android" / "app"
        touch(self.app / "build/intermediates/cxx/RelWithDebInfo/1a2b/obj/arm64-v8a/libappmodules.so")
        # A CMake object or an unrelated .so elsewhere in the project is not an output.
        touch(self.app / "build/intermediates/cxx/RelWithDebInfo/1a2b/obj/arm64-v8a/sub/libother.so")
        touch(self.app / "build/intermediates/merged_native_libs/release/out/lib/arm64-v8a/libmystery.so")
        ndk_line = f"CMAKE_ANDROID_NDK:PATH={self.ndk}" if ndk_in_cache else "CMAKE_BUILD_TYPE:STRING=Release"
        touch(self.app / ".cxx/RelWithDebInfo/1a2b/arm64-v8a/CMakeCache.txt",
              f"# cache\nCMAKE_ANDROID_NDK_VERSION:STRING=27.1\n{ndk_line}\n")
        self.libs = touch(tmp / "libs.txt", LIBS)
        self.tree = touch(tmp / "tree.txt", TREE)

    def run(self) -> str:
        cwd = os.getcwd()
        os.chdir(self.tmp)
        try:
            return so.collect(self.libs, self.tree, self.cache, [], [Path("android")])
        finally:
            os.chdir(cwd)


def lines(text: str) -> dict[str, str]:
    out = {}
    for ln in text.splitlines():
        if not ln.startswith("#"):
            name, _, rest = ln.partition(" [")
            out[name] = "[" + rest
    return out


class Collect(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_each_kind_of_origin(self):
        out = lines(Fixture(self.tmp).run())
        self.assertEqual(out["libgifimage.so"],
                         "[arm64-v8a, x86_64]: maven com.facebook.fresco:animated-gif:3.6.0 [arm64-v8a, x86_64]")
        self.assertEqual(out["libreactnative.so"],
                         "[arm64-v8a, x86_64]: maven com.facebook.react:react-android:0.81.5 [arm64-v8a, x86_64]")
        self.assertEqual(out["libappmodules.so"], "[arm64-v8a]: built android/app [arm64-v8a]")

    def test_several_origins_each_with_its_abis(self):
        out = lines(Fixture(self.tmp).run())
        self.assertEqual(out["libc++_shared.so"],
                         "[arm64-v8a, x86_64]: maven com.facebook.react:react-android:0.81.5 [arm64-v8a]; "
                         "ndk 27.1.12297006 [arm64-v8a, x86_64]")

    def test_unknown_and_outputs_only(self):
        text = Fixture(self.tmp).run()
        out = lines(text)
        # Only in merged_native_libs (a packaging folder, not a build output): no origin.
        self.assertEqual(out["libmystery.so"], "[arm64-v8a]: (unknown)")
        # Only in a subfolder of obj/<abi>/: not a build output.
        self.assertEqual(out["libother.so"], "[arm64-v8a]: (unknown)")
        # A jar's jni/ entries are not packaged as native libraries.
        self.assertEqual(out["libnotanaar.so"], "[arm64-v8a]: (unknown)")

    def test_ndk_line(self):
        text = Fixture(self.tmp).run()
        self.assertIn("# ndk used: 27.1.12297006 by android/app", text.splitlines())

    def test_ndk_only_from_the_builds(self):
        text = Fixture(self.tmp, ndk_in_cache=False).run()
        self.assertNotIn("ndk ", text.replace("# ndk used", ""))
        self.assertEqual(lines(text)["libc++_shared.so"],
                         "[arm64-v8a, x86_64]: maven com.facebook.react:react-android:0.81.5 [arm64-v8a]")

    def test_deterministic(self):
        self.assertEqual(Fixture(self.tmp).run(), Fixture(Path(tempfile.mkdtemp(dir=self.tmp))).run())

    def test_unrecorded_group_is_an_error(self):
        f = Fixture(self.tmp)
        touch(f.tree, TREE.replace("org.jetbrains.kotlin:kotlin-stdlib", "org.example:unknown"))
        with self.assertRaises(so.gn.NoticeError):
            f.run()

    def test_bad_libs_line(self):
        f = Fixture(self.tmp)
        touch(f.libs, "lib/arm64-v8a/libx.so\n")
        with self.assertRaises(so.OriginError):
            f.run()
        touch(f.libs, "# only a header\n")
        with self.assertRaises(so.OriginError):
            f.run()


class Helpers(unittest.TestCase):
    def test_ndk_revision_unknown(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(so.ndk_revision(Path(d) / "26.0"), "unknown revision (26.0)")

    def test_ndks_prefer_cmake_android_ndk(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            c = touch(p / "proj" / ".cxx" / "Rel" / "h" / "x86_64" / "CMakeCache.txt",
                      "CMAKE_ANDROID_NDK:PATH=/b\nANDROID_NDK:PATH=/a\n")
            self.assertEqual(so.ndks_used([c]), {Path("/b"): {(p / "proj").as_posix()}})
            c2 = touch(p / "other" / ".cxx" / "CMakeCache.txt", "ANDROID_NDK:UNINITIALIZED=/a\n")
            c3 = touch(p / "third" / ".cxx" / "arm64-v8a" / "CMakeCache.txt", "CMAKE_ANDROID_NDK:PATH=/b\n")
            self.assertEqual(so.ndks_used([c, c2, c3]),
                             {Path("/b"): {(p / "proj").as_posix(), (p / "third").as_posix()},
                              Path("/a"): {(p / "other").as_posix()}})

    def test_main_writes_and_reports(self):
        with tempfile.TemporaryDirectory() as d:
            f = Fixture(Path(d))
            out = Path(d) / "origins.txt"
            cwd = os.getcwd()
            os.chdir(d)
            try:
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    rc = so.main(["--libs", str(f.libs), "--out", str(out), "--tree", str(f.tree),
                                  "--cache", str(f.cache), "--build-root", "android"])
            finally:
                os.chdir(cwd)
            self.assertEqual(rc, 0)
            self.assertIn("(3 without a known origin)", buf.getvalue())
            self.assertTrue(out.read_text(encoding="utf-8").startswith("# Where each native library"))


if __name__ == "__main__":
    unittest.main()

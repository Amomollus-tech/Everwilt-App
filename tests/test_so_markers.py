"""Tests for scripts/so_markers.py (standard library only)."""

import contextlib
import importlib.util
import io
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("so_markers", REPO / "scripts" / "so_markers.py")
sm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sm)


def write_apk(path: Path, files: dict) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)


class Markers(unittest.TestCase):
    def test_versioned_and_plain_markers(self):
        data = (b"\x7fELF\x00\x00libjpeg-turbo version 2.1.5.1\x00_ZN5folly7dynamicE\x00"
                b"_ZN17double_conversion6StrtodE\x00\x01WebPDecodeRGBA\x00")
        self.assertEqual(sm.markers_in(data),
                         ["double-conversion", "folly", "libjpeg-turbo 2.1.5.1", "libwebp API"])

    def test_fmt_version_follows_the_length_prefix(self):
        # "3v11" is the 3-character name v11 followed by more mangling; "2v9" is v9.
        self.assertEqual(sm.markers_in(b"\x00_ZN3fmt3v118internal\x00"), ["fmt 11"])
        self.assertEqual(sm.markers_in(b"\x00_ZN3fmt2v96detail\x00"), ["fmt 9"])

    def test_glog_and_gflags_are_whole_words_any_case(self):
        self.assertEqual(sm.markers_in(b"\x00GLOG_logtostderr\x00"), ["glog"])
        self.assertEqual(sm.markers_in(b"\x00src/glog/logging.cc\x00"), ["glog"])
        self.assertEqual(sm.markers_in(b"\x00xglogx and fooglog\x00"), [])
        self.assertEqual(sm.markers_in(b"\x00the gflags library\x00"), ["gflags"])

    def test_marker_split_by_unprintable_byte_is_not_found(self):
        self.assertEqual(sm.markers_in(b"5fo\x00lly 17double\x01_conversion"), [])

    def test_short_runs_are_ignored_like_strings(self):
        # "glog" alone is a 4-character run: `strings -n 5` would not show it.
        self.assertEqual(sm.markers_in(b"\x00glog\x00"), [])
        self.assertEqual(sm.markers_in(b"\x00 glog\x00"), ["glog"])

    def test_repeats_count_once_and_labels_sorted(self):
        data = b"\x005folly 5folly 5boost 6google 10fast_float\x00"
        self.assertEqual(sm.markers_in(data), ["boost", "fast_float", "folly", "google:: (glog or gflags)"])

    def test_render_none_and_order(self):
        text = sm.render([("arm64-v8a", "liba.so", []), ("arm64-v8a", "libb.so", ["folly", "glog"])])
        body = [ln for ln in text.splitlines() if not ln.startswith("#")]
        self.assertEqual(body, ["arm64-v8a/liba.so: (none)", "arm64-v8a/libb.so: folly; glog"])


class Apk(unittest.TestCase):
    def test_scan_sorted_by_abi_and_name_only_lib_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "app.apk"
            write_apk(apk, {
                "lib/x86_64/libz.so": b"\x00_ZN5folly1xE\x00",
                "lib/arm64-v8a/libz.so": b"\x00_ZN5folly1xE\x00",
                "lib/arm64-v8a/liba.so": b"\x00nothing here\x00",
                "lib/arm64-v8a/sub/libno.so": b"\x00_ZN5folly1xE\x00",
                "assets/libno.so": b"\x00_ZN5folly1xE\x00",
            })
            body = [ln for ln in sm.scan_apk(apk).splitlines() if not ln.startswith("#")]
        self.assertEqual(body, ["arm64-v8a/liba.so: (none)", "arm64-v8a/libz.so: folly", "x86_64/libz.so: folly"])

    def test_no_native_libraries_is_an_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "app.apk"
            write_apk(apk, {"classes.dex": b"dex"})
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(sm.main(["--apk", str(apk), "--out", str(Path(tmp) / "o.txt")]), 2)

    def test_unreadable_apk_is_an_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "app.apk"
            apk.write_bytes(b"not a zip")
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(sm.main(["--apk", str(apk), "--out", str(Path(tmp) / "o.txt")]), 2)

    def test_main_writes_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk, out = Path(tmp) / "app.apk", Path(tmp) / "o.txt"
            write_apk(apk, {"lib/x86_64/liba.so": b"\x00libpng version 1.6.43\x00"})
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(sm.main(["--apk", str(apk), "--out", str(out)]), 0)
            self.assertIn("x86_64/liba.so: libpng 1.6.43", out.read_text())


if __name__ == "__main__":
    unittest.main()

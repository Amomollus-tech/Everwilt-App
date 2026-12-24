"""Unit tests for row_tops() and list_moved() from scripts/emulator_smoke.py.

Import is done after setting sys.argv to avoid the module-level APK = sys.argv[1] side effect.
No adb calls are made; only pure functions are exercised with synthetic node dicts.
"""
import os
import sys
import unittest

# Make the script importable without running its top-level argv access.
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "scripts")))
_argv = sys.argv
sys.argv = ["emulator_smoke.py", "dummy.apk"]  # satisfy APK = sys.argv[1]
try:
    from emulator_smoke import list_moved, row_tops  # noqa: E402
finally:
    sys.argv = _argv  # leave the test runner's own arguments untouched


def node(text="", desc="", top=0, left=0, right=100, bottom=None):
    """Synthetic uiautomator node. bounds = [left,top][right,bottom]."""
    if bottom is None:
        bottom = top + 40
    bounds = f"[{left},{top}][{right},{bottom}]"
    return {"text": text, "content-desc": desc, "bounds": bounds}


class TestSmokeHelpers(unittest.TestCase):
    def test_still_page(self):
        ns = [node("Header", top=10), node("Item 1", top=100), node("Tab", desc="Dashboard", top=800)]
        prev = row_tops(ns)
        cur = row_tops(ns)
        self.assertFalse(list_moved(prev, cur))

    def test_ticking_readout(self):
        # Changing text drops the key out of the comparison.
        prev_ns = [node("00:01", top=50), node("Static", top=200)]
        cur_ns = [node("00:02", top=50), node("Static", top=200)]
        prev = row_tops(prev_ns)
        cur = row_tops(cur_ns)
        self.assertFalse(list_moved(prev, cur))

    def test_progress_bar_width_only(self):
        # Width change keeps the same top; key is the text/desc.
        prev_ns = [node("Progress", top=100, right=50)]
        cur_ns = [node("Progress", top=100, right=80)]
        prev = row_tops(prev_ns)
        cur = row_tops(cur_ns)
        self.assertEqual(prev, cur)
        self.assertFalse(list_moved(prev, cur))

    def test_one_row_scroll(self):
        # Shared labels move down by one row height.
        prev_ns = [node("Item 1", top=100), node("Item 2", top=140), node("Item 3", top=180)]
        cur_ns = [node("Item 1", top=140), node("Item 2", top=180), node("Item 3", top=220)]
        prev = row_tops(prev_ns)
        cur = row_tops(cur_ns)
        self.assertTrue(list_moved(prev, cur))

    def test_whole_screen_scroll(self):
        # Header and tab bar stay; many new rows appear.
        prev_ns = [node("Header", top=10), node("Item A", top=100), node("Item B", top=140), node("Tab", top=800)]
        cur_ns = [node("Header", top=10), node("Item C", top=100), node("Item D", top=140), node("Item E", top=180), node("Tab", top=800)]
        prev = row_tops(prev_ns)
        cur = row_tops(cur_ns)
        self.assertTrue(list_moved(prev, cur))

    def test_duplicate_labels(self):
        # Duplicates are dropped from the tops map.
        ns = [node("Same", top=100), node("Same", top=200), node("Unique", top=300)]
        tops = row_tops(ns)
        self.assertNotIn(("Same", ""), tops)
        self.assertIn(("Unique", ""), tops)

    def test_exactly_two_new_labels_still(self):
        prev_ns = [node("Static", top=100), node("Header", top=10)]
        cur_ns = [node("Static", top=100), node("Header", top=10), node("New1", top=200), node("New2", top=240)]
        prev = row_tops(prev_ns)
        cur = row_tops(cur_ns)
        self.assertFalse(list_moved(prev, cur))  # live=2

    def test_exactly_three_new_labels_moved(self):
        prev_ns = [node("Static", top=100), node("Header", top=10)]
        cur_ns = [
            node("Static", top=100),
            node("Header", top=10),
            node("New1", top=200),
            node("New2", top=240),
            node("New3", top=280),
        ]
        prev = row_tops(prev_ns)
        cur = row_tops(cur_ns)
        self.assertTrue(list_moved(prev, cur))


if __name__ == "__main__":
    unittest.main()

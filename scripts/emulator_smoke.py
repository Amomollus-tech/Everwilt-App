#!/usr/bin/env python3
"""Emulator smoke test for the Everwilt preview APK (CI only, synthetic data).

Drives the installed release build through adb + uiautomator and exercises the
real expo-sqlite path: fresh-install migration (exclusive transaction), a
preference write, force-stop and relaunch, and the Android back behaviour.
Fails on any assertion or on a fatal exception from the app process.

With LEGACY_APK (a pre-encryption build), first checks an in-place upgrade:
data saved by the plaintext build must survive into the encrypted database.

Usage: emulator_smoke.py APK [SCREENSHOT_DIR] [LEGACY_APK]
"""
import base64
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PKG = "com.amomollustech.everwilt"
APK = sys.argv[1]
SHOTS = sys.argv[2] if len(sys.argv) > 2 else "emulator-shots"
LEGACY = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None


def adb(*args, check=True, capture=True):
    r = subprocess.run(["adb", *args], capture_output=capture, text=True, timeout=120)
    if check and r.returncode != 0:
        raise RuntimeError(f"adb {' '.join(args)} failed: {r.stderr or r.stdout}")
    return r.stdout


def nodes():
    for _ in range(5):
        adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
        xml = adb("shell", "cat", "/sdcard/ui.xml", check=False)
        if "<hierarchy" in xml:
            xml = xml[xml.index("<?xml") if "<?xml" in xml else xml.index("<hierarchy"):]
            return list(ET.fromstring(xml).iter("node"))
        time.sleep(1)
    raise RuntimeError("uiautomator dump failed")


def find(ns, *, text=None, desc=None, prefix=None):
    for n in ns:
        if text is not None and n.get("text") == text:
            return n
        if prefix is not None and (n.get("text") or "").startswith(prefix):
            return n
        if desc is not None and n.get("content-desc") == desc:
            return n
    return None


def wait_for(timeout=30, **kw):
    end = time.time() + timeout
    while time.time() < end:
        n = find(nodes(), **kw)
        if n is not None:
            return n
        time.sleep(1)
    raise AssertionError(f"Timed out waiting for {kw}")


def screen_size():
    m = re.search(r"(\d+)x(\d+)", adb("shell", "wm", "size"))
    return (int(m.group(1)), int(m.group(2))) if m else (1080, 2400)


def scroll_to(max_swipes=6, up=False, **kw):
    """Scroll the content area (down, or up) until a node matching kw is visible."""
    w, h = screen_size()
    y1, y2 = (int(h * 0.3), int(h * 0.7)) if up else (int(h * 0.7), int(h * 0.3))
    for _ in range(max_swipes + 1):
        n = find(nodes(), **kw)
        if n is not None:
            return n
        adb("shell", "input", "swipe", str(w // 2), str(y1), str(w // 2), str(y2), "300")
        time.sleep(1)
    raise AssertionError(f"Could not scroll to {kw}")


def absent(**kw):
    n = find(nodes(), **kw)
    if n is not None:
        raise AssertionError(f"Expected {kw} to be absent")


def tap(node):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
    adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))


def launch():
    adb("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")


def resumed_package():
    out = adb("shell", "dumpsys", "activity", "activities", check=False)
    m = re.search(r"(?:mResumedActivity|topResumedActivity)[^\n]*?\s([\w.]+)/", out)
    return m.group(1) if m else ""


def shot(name):
    os.makedirs(SHOTS, exist_ok=True)
    path = os.path.join(SHOTS, f"{name}.png")
    with open(path, "wb") as f:
        f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=60).stdout)
    small = os.path.join(SHOTS, f"{name}.jpg")
    try:
        if subprocess.run(["convert", path, "-resize", "40%", "-quality", "70", small], capture_output=True).returncode == 0:
            path = small
    except OSError:
        pass  # ImageMagick not installed: emit the full-size PNG
    with open(path, "rb") as f:
        data = base64.b64encode(f.read()).decode()
    print(f"SCREENSHOT_BEGIN {name} {os.path.basename(path)}")
    print(data)
    print(f"SCREENSHOT_END {name}")


def check_no_crash():
    log = adb("logcat", "-d", "-b", "crash", check=False)
    if PKG in log and "FATAL EXCEPTION" in log:
        print(log[-4000:])
        raise AssertionError("App crashed (see crash buffer above)")


def step(msg):
    print(f"--- {msg}", flush=True)


def upgrade_from_legacy():
    step("upgrade: install pre-encryption (plaintext) build")
    adb("uninstall", PKG, check=False)
    adb("install", LEGACY)
    launch()
    wait_for(text="Dashboard", timeout=60)
    tap(wait_for(desc="Settings"))
    tap(wait_for(desc="Hide Reference library"))
    wait_for(text="Reference library (hidden)")
    adb("shell", "am", "force-stop", PKG)

    step("upgrade: install encrypted build over it (data kept)")
    adb("install", "-r", APK)
    launch()
    wait_for(text="Dashboard", timeout=60)
    wait_for(text="Agenda")
    absent(text="Reference library")
    tap(wait_for(desc="Settings"))
    wait_for(text="Reference library (hidden)")
    status = scroll_to(prefix="Storage: encrypted on this device (SQLCipher ")
    print("storage status:", status.get("text"))
    if "verified unreadable without key" not in (status.get("text") or ""):
        raise AssertionError("Encryption-at-rest self-check not reported")
    shot("00-upgraded-settings")
    check_no_crash()

    step("upgrade: relaunch reads the encrypted database again")
    adb("shell", "am", "force-stop", PKG)
    launch()
    wait_for(text="Agenda", timeout=60)
    absent(text="Reference library")


def main():
    adb("logcat", "-c", check=False)
    if LEGACY:
        upgrade_from_legacy()
    else:
        print("::warning::No legacy APK supplied; plaintext-to-encrypted upgrade not tested")
    step("install (fresh)")
    adb("uninstall", PKG, check=False)
    adb("install", "-r", APK)

    step("cold start: key minted, SQLCipher DB created, migration v0->v1 on the keyed connection")
    launch()
    wait_for(text="Dashboard", timeout=60)
    wait_for(text="Agenda")
    wait_for(text="3 planned")
    shot("01-dashboard-cold-start")
    check_no_crash()

    step("open Settings and hide Agenda (write through main connection)")
    tap(wait_for(desc="Settings"))
    tap(wait_for(desc="Hide Agenda"))
    wait_for(desc="Show Agenda")
    wait_for(text="Agenda (hidden)")
    shot("02-settings-agenda-hidden")
    scroll_to(prefix="Storage: encrypted on this device (SQLCipher ")

    step("back button: Settings -> Dashboard")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    wait_for(text="Reference library")
    absent(text="Agenda")
    if resumed_package() not in ("", PKG):
        raise AssertionError("Back from Settings left the app")

    step("force-stop and relaunch: hidden widget must persist")
    adb("shell", "am", "force-stop", PKG)
    time.sleep(1)
    launch()
    wait_for(text="Reference library", timeout=60)
    absent(text="Agenda")
    shot("03-dashboard-after-relaunch")
    tap(wait_for(desc="Settings"))
    wait_for(desc="Show Agenda")

    step("restore defaults and verify after another relaunch")
    tap(scroll_to(desc="Restore default layout"))
    time.sleep(1)
    scroll_to(up=True, desc="Hide Agenda")
    adb("shell", "am", "force-stop", PKG)
    launch()
    wait_for(text="Agenda", timeout=60)

    step("back button on Dashboard leaves the app")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(2)
    pkg = resumed_package()
    if pkg == PKG:
        raise AssertionError("Back on Dashboard did not leave the app")

    check_no_crash()
    print("EMULATOR SMOKE TEST PASSED")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        try:
            shot("99-failure")
            print(adb("logcat", "-d", "-t", "300", check=False)[-8000:])
        except Exception as e:  # noqa: BLE001
            print(f"(could not capture failure diagnostics: {e})")
        raise

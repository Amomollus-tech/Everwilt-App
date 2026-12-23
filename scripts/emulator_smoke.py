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
        adb("shell", "rm", "-f", "/sdcard/ui.xml", check=False)  # never parse a stale dump
        adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
        xml = adb("shell", "cat", "/sdcard/ui.xml", check=False)
        if "<hierarchy" in xml:
            xml = xml[xml.index("<?xml") if "<?xml" in xml else xml.index("<hierarchy"):]
            return list(ET.fromstring(xml).iter("node"))
        time.sleep(1)
    raise RuntimeError("uiautomator dump failed")


def find(ns, *, text=None, desc=None, prefix=None, itext=None):
    for n in ns:
        if itext is not None and (n.get("text") or "").lower() == itext.lower():
            return n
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
            cy = center(n)[1]
            if h * 0.2 <= cy <= h * 0.75:
                return n
            # Visible but near the header or the tab bar: nudge it toward the middle
            # so a tap can't land on another control.
            a, b = (int(h * 0.6), int(h * 0.4)) if cy > h * 0.75 else (int(h * 0.4), int(h * 0.6))
            adb("shell", "input", "swipe", str(w // 2), str(a), str(w // 2), str(b), "400")
            time.sleep(1)
            n2 = find(nodes(), **kw)
            if n2 is not None:
                return n2
            continue
        adb("shell", "input", "swipe", str(w // 2), str(y1), str(w // 2), str(y2), "300")
        time.sleep(1)
    raise AssertionError(f"Could not scroll to {kw}")


def scroll_either(max_swipes=12, **kw):
    """scroll_to downward first, then upward: for controls whose position above or below the
    current view changes with layout (the search field moved above Discovery, C22 #1)."""
    try:
        return scroll_to(max_swipes=max_swipes, **kw)
    except AssertionError:
        return scroll_to(max_swipes=max_swipes, up=True, **kw)


def absent(**kw):
    n = find(nodes(), **kw)
    if n is not None:
        raise AssertionError(f"Expected {kw} to be absent")


def center(node):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
    return (x1 + x2) // 2, (y1 + y2) // 2


def tap(node):
    x, y = center(node)
    adb("shell", "input", "tap", str(x), str(y))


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


def visible_texts():
    return [t for t in ((n.get("text") or n.get("content-desc") or "").strip() for n in nodes()) if t]


def wait_any(options, timeout=60, report_every=None):
    """Wait until any of several matchers is visible; returns (index, node)."""
    end = time.time() + timeout
    start = time.time()
    last = start
    while time.time() < end:
        if report_every and time.time() - last >= report_every:
            last = time.time()
            print(f"  [{time.time() - start:.0f}s] on screen: {visible_texts()[:12]}", flush=True)
        ns = nodes()
        for i, kw in enumerate(options):
            n = find(ns, **kw)
            if n is not None:
                return i, n
        time.sleep(1)
    raise AssertionError(f"Timed out waiting for any of {options}")


def keyboard_shown():
    return "mInputShown=true" in adb("shell", "dumpsys", "input_method", check=False)


def hide_keyboard():
    """Back only when the keyboard is up; otherwise Back would leave the screen."""
    if keyboard_shown():
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
        time.sleep(0.7)


def type_into(desc, value):
    hide_keyboard()
    tap(scroll_either(desc=desc))
    time.sleep(0.5)
    adb("shell", "input", "keyevent", "KEYCODE_MOVE_END")
    adb("shell", "input", "keyevent", *(["67"] * 40))  # clear
    adb("shell", "input", "text", value)
    hide_keyboard()


PASSPHRASE = "garden-ledger-2026"
LOCK_PASS = "lockpass42"
RELOCK_CYCLES = 10


def report_kdf(require_native=True):
    log = adb("logcat", "-d", "-s", "ReactNativeJS:V", check=False)
    lines = [l.split("[everwilt]", 1)[-1].strip() for l in log.splitlines() if "argon2id" in l]
    for l in lines:
        print("  KDF:", l)
    if require_native:
        if not any("self-check ok" in l for l in lines):
            raise AssertionError("Native Argon2id self-check did not pass")
        if any("engine=js" in l for l in lines):
            raise AssertionError("A derivation fell back to the JS engine")


def backup_and_restore():
    step("backup: hide Overview, create encrypted backup")
    adb("shell", "mkdir", "-p", "/sdcard/Documents", check=False)
    adb("shell", "rm", "-f", "/sdcard/Documents/*.everwiltbackup", check=False)
    tap(wait_for(desc="Settings"))
    tap(scroll_to(desc="Hide Overview"))
    scroll_to(text="Overview (hidden)", up=True)
    tap(scroll_to(desc="Create encrypted backup"))
    wait_for(text="Create encrypted backup")
    type_into("Backup passphrase", PASSPHRASE)
    type_into("Confirm passphrase", PASSPHRASE)
    t0 = time.time()
    tap(scroll_to(desc="Create backup"))

    step("backup: choose Documents in the Android folder picker")
    _, use = wait_any([{"itext": "Use this folder"}], timeout=900, report_every=30)
    print(f"key derivation + encryption + verify took ~{time.time() - t0:.1f}s before the picker appeared")
    tap(use)
    _, allow = wait_any([{"itext": "Allow"}], timeout=30)
    tap(allow)
    wait_for(text="Backup saved", timeout=120)
    report_kdf()
    diag = find(nodes(), prefix="Preview diagnostic: encrypting took ")
    print("diagnostic:", diag.get("text") if diag is not None else "(not visible)")

    step("backup: file exists with EWBACKUP signature")
    listing = adb("shell", "ls", "/sdcard/Documents/", check=False)
    names = [x for x in listing.split() if x.endswith(".everwiltbackup")]
    if len(names) != 1:
        raise AssertionError(f"Expected one backup file, found: {listing!r}")
    name = names[0]
    magic = adb("shell", "head", "-c", "8", f"/sdcard/Documents/{name}", check=False)
    if magic != "EWBACKUP":
        raise AssertionError(f"Backup file signature was {magic!r}")
    print("backup file:", name)
    tap(wait_for(desc="Done"))
    scroll_to(prefix="Last successful backup: ")

    calendar_delete()
    tap(wait_for(desc="Settings"))
    step("restore: change layout, then restore the backup")
    tap(scroll_to(desc="Show Overview", up=True))
    time.sleep(1)  # let the save land before looking for the new heading
    wait_any([{"text": "Overview"}], timeout=10)
    tap(scroll_to(desc="Restore from backup"))
    tap(wait_for(desc="Choose backup"))
    i, _ = wait_any([{"text": name}, {"desc": "Show roots"}], timeout=30)
    if i == 1:
        tap(wait_for(desc="Show roots"))
        _, root = wait_any([{"prefix": "sdk_gphone"}, {"itext": "Internal storage"}, {"prefix": "Android SDK"}], timeout=15)
        tap(root)
        tap(wait_for(text="Documents"))
    tap(wait_for(text=name, timeout=30))

    step("restore: wrong passphrase is refused, nothing changes")
    type_into("Backup passphrase", "garden-ledger-2025")
    tap(scroll_to(desc="Open backup"))
    wait_any([{"prefix": "This backup could not be opened."}], timeout=900, report_every=30)

    step("restore: correct passphrase, confirm, replace")
    type_into("Backup passphrase", PASSPHRASE)
    tap(scroll_to(desc="Open backup"))
    wait_any([{"text": "Backup ready to restore"}], timeout=900, report_every=30)
    wait_any([{"prefix": "Contains: dashboard layout, 1 calendar event, 1 library entry, 1 tag"}], timeout=10)
    report_kdf()
    tap(scroll_to(desc="Replace records"))
    wait_for(text="Restore complete", timeout=60)
    tap(wait_for(desc="Done"))
    scroll_to(text="Overview (hidden)", up=True)

    step("restore: survives force-stop and relaunch")
    adb("shell", "am", "force-stop", PKG)
    launch()
    wait_for(text="Agenda", timeout=60)
    absent(text="Overview")
    check_no_crash()


def report_wiltglass_perf():
    log = adb("logcat", "-d", "-s", "ReactNativeJS:V", check=False)
    for l in log.splitlines():
        if "wiltglass getState" in l:
            print("  perf:", l.split("[everwilt]", 1)[-1].strip())


def calendar_create():
    step("calendar: add a one-off event for today")
    tap(wait_for(desc="Calendar"))
    tap(scroll_to(desc="Add event"))
    wait_for(text="New event")
    type_into("Title", "Dentist")
    tap(scroll_to(desc="Save"))
    wait_for(text="Event saved.", timeout=20)
    scroll_to(prefix="Dentist")
    shot("04-calendar-parchment")


def library_create():
    step("library: empty state, add an entry with a new tag")
    tap(wait_for(desc="Library"))
    wait_for(text="Your library is empty")
    tap(scroll_to(desc="Add entry"))
    wait_for(text="New entry")
    type_into("Title", "Zinnia")
    type_into("New tag", "Seeds")
    tap(scroll_to(desc="Add tag"))
    tap(scroll_to(desc="Save"))
    wait_for(text="Entry saved.", timeout=20)
    wait_for(text="Seeds")  # the new tag shows on the entry
    tap(scroll_to(desc="Back to library"))
    scroll_to(text="Zinnia")


def library_check_restored():
    step("library: entry is back after restore")
    tap(wait_for(desc="Library"))
    scroll_to(text="Zinnia")


def calendar_delete():
    step("calendar: delete the event (it is in the backup)")
    tap(wait_for(desc="Calendar"))
    tap(scroll_to(text="Dentist"))
    wait_for(text="Edit event")
    tap(scroll_to(desc="Delete"))
    tap(wait_for(desc="Delete"))
    wait_for(text="Event deleted.", timeout=20)
    if find(nodes(), prefix="Dentist") is not None:
        raise AssertionError("Event still listed after delete")


def calendar_check_restored():
    step("calendar: event is back after restore")
    tap(wait_for(desc="Calendar"))
    scroll_to(prefix="Dentist")


def wg(max_swipes=8, **kw):
    """A control on the full-screen Wiltglass or in its open leaf (scrolls only inside the leaf)."""
    w, h = screen_size()
    for i in range(2 * max_swipes + 1):
        n = find(nodes(), **kw)
        if n is not None and center(n)[1] < h * 0.97:
            return n
        a, b = (0.85, 0.55) if i < max_swipes else (0.55, 0.85)
        adb("shell", "input", "swipe", str(w // 2), str(int(h * a)), str(w // 2), str(int(h * b)), "300")
        time.sleep(1)
    raise AssertionError(f"Not found on Wiltglass: {kw}; on screen: {[n.get('content-desc') or n.get('text') for n in nodes() if n.get('content-desc') or n.get('text')]}")


def wg_open(leaf):
    tap(wait_for(desc=leaf))
    title = "Measured time" if leaf == "Timer" else leaf
    wait_for(desc=f"Close {title}")


def wg_close(title):
    tap(wait_for(desc=f"Close {title}"))
    wait_for(desc="Back to dashboard")


def wg_enter():
    tap(wait_for(desc="Dashboard"))
    tap(scroll_to(desc="Open Wiltglass"))
    wait_for(desc="Back to dashboard")


def wg_home():
    tap(wait_for(desc="Back to dashboard"))
    wait_for(desc="Library")


def raw_screen():
    """An uncompressed RGBA screenshot (needs no image library): width, height, bytes."""
    raw = subprocess.run(["adb", "exec-out", "screencap"], capture_output=True, timeout=60).stdout
    w, h = int.from_bytes(raw[0:4], "little"), int.from_bytes(raw[4:8], "little")
    head = len(raw) - w * h * 4  # 12 or 16 bytes, by Android version
    if head not in (12, 16):
        raise AssertionError(f"Unexpected screencap format: {w}x{h}, {len(raw)} bytes")
    return w, h, raw[head:]


def bright(screen, x, y, r=2):
    """Mean brightness (0-255) of a small square of a screenshot."""
    w, _, px = screen
    v = [sum(px[4 * (j * w + i):4 * (j * w + i) + 3]) / 3 for j in range(y - r, y + r + 1) for i in range(x - r, x + r + 1)]
    return sum(v) / len(v)


def opal_points():
    """Screen positions of the seven opals, from the Home and Settings buttons (src/wiltglass/layout.ts)."""
    ns = nodes()
    hx, hy = center(find(ns, desc="Back to dashboard"))
    sx, sy = center(find(ns, desc="Settings"))
    k = (sy - hy) / (1441 - 186)  # their centres on the 841 x 1870 picture
    opals = [(144, 410), (128, 494), (127, 576), (128, 658), (129, 740), (131, 822), (132, 906)]
    return [(round(hx + (x - 437) * k), round(hy + (y - 186) * k)) for x, y in opals]


def wiltglass():
    step("wiltglass: the instrument fills the screen (no tabs), start, opals move with the beat")
    wg_enter()
    absent(desc="Library")
    shot("05-wiltglass-idle")
    pts = opal_points()
    start = wait_for(desc="Start")
    sx, sy = center(start)

    def grab():
        screen = raw_screen()
        return [bright(screen, x, y) for x, y in pts]
    dark = grab()
    adb("logcat", "-c", check=False)
    tap(start)
    t0 = time.time()
    # While it plays the UI is never idle, so uiautomator can't dump it: act by position, look at pixels.
    levels = []
    for _ in range(16):
        levels.append(sum(1 for a, b in zip(grab(), dark) if a > b + 40))
        time.sleep(0.13)
    print("  opals lit in successive screenshots:", levels)
    if max(levels) < 4 or len(set(levels)) < 3:
        raise AssertionError(f"The opals do not follow the beat: {levels}")
    time.sleep(max(0, 6 - (time.time() - t0)))
    shot("05-wiltglass-playing")
    log = adb("logcat", "-d", "-s", "ReactNativeJS:V", "EverwiltWiltglass:V", check=False)
    if "wiltglass start resolved" not in log:
        raise AssertionError("Engine start did not resolve")
    stats = [l.split("EverwiltWiltglass: ", 1)[-1] for l in log.splitlines() if "stats written=" in l]
    print("  engine:", stats[-1] if stats else "(no stats yet)")
    step("wiltglass: pause (by position), verify counts while idle")
    adb("shell", "input", "tap", str(sx), str(sy))
    wait_for(desc="Resume", timeout=20)
    report_wiltglass_perf()
    wg_open("Settings")
    text = wg(prefix="Beats this session: ").get("text")
    print("  ", text)
    beats = int(re.search(r"Beats this session: (\d+)", text).group(1))
    if beats < 8:
        raise AssertionError(f"Expected at least 8 beats after ~6 s at 120 BPM, got {beats}")
    wg_close("Settings")
    step("wiltglass: resume, then stop")
    stop_xy = center(wait_for(desc="Stop"))
    tap(wait_for(desc="Resume"))
    time.sleep(2)
    adb("shell", "input", "tap", *map(str, stop_xy))
    wait_for(desc="Start", timeout=20)
    absent(desc="Stop")
    check_no_crash()

    step("wiltglass: − and + change the tempo; the back key closes a leaf, not the instrument")
    tap(wait_for(desc="Tempo up 1"))
    wait_tempo(121)
    tap(wait_for(desc="Tempo down 1"))
    wait_tempo(120)
    wg_open("Pulse")
    shot("06-wiltglass-pulse")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    wait_for(desc="Back to dashboard")

    step("wiltglass: 9/8; the quarter triplet disables odd beats (C6 DM04)")
    wg_open("Beat")
    tap(wg(desc="9 beats per bar"))
    wg_close("Beat")
    wait_for(desc="Beat 9/8")
    wg_open("Beat")
    tap(wg(desc="4 beats per bar"))
    wg_close("Beat")
    wg_open("Rhythm")
    tap(wg(desc="Quarter triplet (2 beats)"))
    wg_close("Rhythm")
    wg_open("Beat")
    node = wg(desc="3 beats per bar, unavailable with the quarter triplet")
    if node.get("enabled") == "true":
        raise AssertionError("Odd beat count should be disabled with the quarter triplet")
    tap(node)  # disabled: must not change the selection
    wg_close("Beat")
    wait_for(desc="Beat 4/4")
    wg_open("Rhythm")
    tap(wg(desc="Quarter"))
    wg_close("Rhythm")
    wg_open("Beat")
    wg(desc="3 beats per bar")
    wg_close("Beat")

    step("wiltglass: C16-H sounds: heartbeat beat sound, brass accent at 80%, preview, play")
    wg_open("Sound")
    tap(wg(desc="Beat sound Heartbeat"))
    adb("logcat", "-c", check=False)
    tap(wg(desc="Preview beat sound"))
    time.sleep(1.5)
    tap(wg(desc="Accent sound Brass strike"))
    tap(wg(desc="Accent softer"))
    tap(wg(desc="Accent softer"))
    wg(text="Accent intensity 80%")
    tap(wg(desc="Preview accent"))
    time.sleep(1.5)
    log = adb("logcat", "-d", "-s", "EverwiltWiltglass:V", check=False)
    if "preview tone=heartbeat accent=false" not in log or "preview tone=brass accent=true" not in log:
        raise AssertionError("Sound previews did not play:\n" + log[-2000:])
    shot("07-wiltglass-sounds")
    wg_close("Sound")
    adb("logcat", "-c", check=False)
    tap(wait_for(desc="Start"))
    time.sleep(4)
    adb("shell", "input", "tap", str(sx), str(sy))
    wait_for(desc="Resume", timeout=20)
    log = adb("logcat", "-d", "-s", "EverwiltWiltglass:V", check=False)
    if "tone=heartbeat accent=brass@0.8" not in log:
        raise AssertionError("Engine did not start with the chosen sounds:\n" + log[-2000:])
    wg_open("Settings")
    beats = int(re.search(r"Beats this session: (\d+)", wg(prefix="Beats this session: ").get("text")).group(1))
    print("  heartbeat session beats:", beats)
    if beats < 5:
        raise AssertionError(f"Expected at least 5 beats after ~4 s at 120 BPM with the heartbeat, got {beats}")
    wg_close("Settings")
    tap(wait_for(desc="Stop"))
    wait_for(desc="Start", timeout=20)
    check_no_crash()

    step("wiltglass: save a preset, change tempo, step to the preset from the instrument (C9/C10)")
    wg_open("Presets")
    tap(wg(desc="Save as preset"))
    tap(wg(desc="Preset name"))
    time.sleep(0.7)
    adb("shell", "input", "text", "Practice")  # adb input text stops at spaces
    hide_keyboard()
    tap(wg(desc="Save preset"))
    wg(text="Preset saved.")
    wg_close("Presets")
    wg_open("Pulse")
    tap(wg(desc="Tempo up 10"))
    wg_close("Pulse")
    wait_tempo(130)
    tap(wait_for(desc="Next preset"))
    wait_tempo(120)

    step("wiltglass: the one-minute timer stops the instrument by itself")
    wg_open("Timer")
    tap(wg(desc="Stop after 1 minutes"))
    shot("08-wiltglass-timer")
    wg_close("Measured time")
    adb("logcat", "-c", check=False)
    tap(wait_for(desc="Start"))
    time.sleep(64)
    wait_for(desc="Start", timeout=20)
    if "timer done" not in adb("logcat", "-d", "-s", "EverwiltWiltglass:V", check=False):
        raise AssertionError("The timer did not stop the instrument")
    wait_for(desc="Time is up. The instrument stopped.")
    wg_open("Timer")
    tap(wg(desc="Timer off"))
    wg_close("Measured time")

    step("wiltglass: how it looks at a real phone's size")
    try:
        adb("shell", "wm", "size", "1080x2340")
        adb("shell", "wm", "density", "440")
        time.sleep(4)
        if find(nodes(), desc="Tempo up 1") is None:  # the size change restarted the app
            launch()
            wait_for(desc="Dashboard", timeout=60)
            wg_enter()
        time.sleep(1)
        shot("09-wiltglass-phone")
        tap(wait_for(desc="Start"))
        time.sleep(2.2)
        shot("09-wiltglass-phone-playing")
        adb("shell", "am", "force-stop", PKG)
    finally:
        adb("shell", "wm", "size", "reset")
        adb("shell", "wm", "density", "reset")
    time.sleep(4)
    launch()
    wait_for(desc="Dashboard", timeout=60)
    wg_enter()
    wait_tempo(120)  # settings survived
    wg_home()
    check_no_crash()


def app_lock():
    step("app lock: turn on in Settings")
    tap(wait_for(desc="Settings"))
    tap(scroll_to(desc="Turn on app lock"))
    type_into("New app passphrase", LOCK_PASS)
    type_into("Enter it again", LOCK_PASS)
    tap(scroll_to(desc="Confirm turn on app lock"))
    wait_for(text="App lock is on.", timeout=60)
    step("app lock: relaunch shows only the lock screen")
    adb("shell", "am", "force-stop", PKG)
    launch()
    wait_for(text="Everwilt is locked", timeout=60)
    if find(nodes(), desc="Dashboard") is not None or find(nodes(), text="Agenda") is not None:
        raise AssertionError("App content is reachable behind the lock screen")
    step("app lock: wrong passphrase is refused")
    type_into("App passphrase", "wrongpass1")
    tap(scroll_to(desc="Unlock"))
    wait_for(text="That passphrase is not right.", timeout=60)
    step("app lock: right passphrase unlocks")
    type_into("App passphrase", LOCK_PASS)
    tap(scroll_to(desc="Unlock"))
    wait_for(desc="Dashboard", timeout=60)
    step("app lock: relock after leaving (timeout right away), covered screens hidden")
    tap(wait_for(desc="Settings"))
    tap(scroll_to(desc="Right away"))
    wait_for(text="Saved.", timeout=30)
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    time.sleep(2)
    launch()
    try:
        wait_for(text="Everwilt is locked", timeout=60)
    except AssertionError:
        check_no_crash()  # name a crash (CI run 51138839852 attempt 1) instead of reporting a timeout
        raise
    check_no_crash()
    if find(nodes(), desc="Turn off app lock") is not None:
        raise AssertionError("Settings is reachable behind the relock screen")
    type_into("App passphrase", LOCK_PASS)
    tap(scroll_to(desc="Unlock"))
    scroll_to(desc="Turn off app lock")  # same screen, still mounted
    # G34 (Grok): the relock crash (Fabric "Unable to find viewState", CI run 51138839852) was
    # intermittent, so one cycle can miss it. Repeat the same Home -> relaunch -> relock path.
    step(f"app lock (G34): relock stress, {RELOCK_CYCLES} Home/relaunch cycles, fail on any crash")
    t0 = time.time()
    for i in range(RELOCK_CYCLES):
        adb("shell", "input", "keyevent", "KEYCODE_HOME")
        time.sleep(0.5)
        launch()
        try:
            wait_for(text="Everwilt is locked", timeout=30)
        except AssertionError:
            check_no_crash()
            raise AssertionError(f"Relock cycle {i + 1}: no lock screen")
        check_no_crash()
        type_into("App passphrase", LOCK_PASS)
        tap(scroll_to(desc="Unlock"))
        scroll_to(desc="Turn off app lock")
    print(f"   {RELOCK_CYCLES} relock cycles clean in {time.time() - t0:.0f} s")
    step("app lock: turn off")
    tap(scroll_to(desc="Turn off app lock"))
    type_into("Current app passphrase", LOCK_PASS)
    tap(scroll_to(desc="Confirm turn off app lock"))
    wait_for(text="App lock is off.", timeout=60)
    adb("shell", "am", "force-stop", PKG)
    launch()
    wait_for(desc="Dashboard", timeout=60)
    check_no_crash()



def wait_tempo(bpm, timeout=15):
    """The tempo readout, by its spoken label or (if merged differently) its visible number."""
    end = time.time() + timeout
    while time.time() < end:
        ns = nodes()
        if find(ns, desc=f"Tempo {bpm} beats per minute") is not None or find(ns, text=str(bpm)) is not None:
            return
        try:
            scroll_to(up=True, max_swipes=2, desc=f"Tempo {bpm} beats per minute")
            return
        except AssertionError:
            pass
    raise AssertionError(f"Tempo {bpm} not shown")


def next_node_with_desc_prefix(prefix, swipes=6):
    """Find a node whose content-desc starts with prefix, scrolling down then up."""
    for direction in (False, True):
        for _ in range(swipes):
            n = next((x for x in nodes() if (x.get("content-desc") or "").startswith(prefix)), None)
            if n is not None:
                return scroll_to(desc=n.get("content-desc"), max_swipes=2, up=direction)
            w, h = screen_size()
            y1, y2 = (int(h * 0.3), int(h * 0.7)) if direction else (int(h * 0.7), int(h * 0.3))
            adb("shell", "input", "swipe", str(w // 2), str(y1), str(w // 2), str(y2), "300")
    raise AssertionError(f"No node with content-desc starting {prefix!r}")


def open_seed():
    tap(wait_for(desc="Library"))
    tap(wait_for(desc="Blighted Seed media"))


def seed_media():
    """Blighted Seed (C11 slices 1-4, G15/G16/G18) through the real Library screen."""
    import struct, tempfile, wave
    step("seed: synthetic 30 s tone in Music; add the folder from Library -> Blighted Seed")
    tmp = os.path.join(tempfile.mkdtemp(), "tone.wav")
    with wave.open(tmp, "wb") as w:  # 30 s square-ish tone at 8 kHz, synthetic
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b"".join(struct.pack("<h", 3000 if (i // 9) % 2 else -3000) for i in range(240000)))
    adb("shell", "mkdir", "-p", "/sdcard/Music/EverwiltTest")
    adb("push", tmp, "/sdcard/Music/EverwiltTest/tone.wav")
    adb("push", tmp, "/sdcard/Music/EverwiltTest/tone2.wav")  # a second synthetic file to discover
    open_seed()
    wait_for(text="No media yet", timeout=20)
    tap(next_node_with_desc_prefix("Add folder to Blighted Seed", swipes=4))
    _, use = wait_any([{"itext": "Use this folder"}], timeout=60)
    tap(use)
    _, allow = wait_any([{"itext": "Allow"}], timeout=30)
    tap(allow)
    print("  ", wait_for(prefix="2 added", timeout=30).get("text"))

    step("collection (C16-A): choose the starting collection; the other file stays locked")
    tap(next_node_with_desc_prefix("Include tone.wav", swipes=6))
    tap(next_node_with_desc_prefix("Start my collection", swipes=6))
    tap(wait_for(desc="Confirm start collection"))
    scroll_to(text="Your collection starts with 1 entry.", up=True, max_swipes=8)
    next_node_with_desc_prefix("Play tone.wav", swipes=8)
    if any((n.get("content-desc") or "").startswith("Play tone2.wav") for n in nodes()):
        raise AssertionError("A locked entry is playable")

    step("collection (C16-C): Discover offers the locked file; choosing it unlocks it once")
    tap(next_node_with_desc_prefix("Discover new media", swipes=8))
    tap(next_node_with_desc_prefix("Choose tone2.wav", swipes=8))
    scroll_to(text="“tone2.wav” is now in your collection.", up=True, max_swipes=8)
    shot("06-seed-collection")
    next_node_with_desc_prefix("Play tone2.wav", swipes=8)
    scroll_to(prefix="Nothing can be discovered right now", up=True, max_swipes=8)

    step("collection (C16-E): archive hides it, restore brings it back")
    tap(next_node_with_desc_prefix("Archive tone2.wav", swipes=8))
    scroll_to(prefix="“tone2.wav” archived.", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Show archived", swipes=10))
    tap(next_node_with_desc_prefix("Restore tone2.wav", swipes=10))
    scroll_to(text="“tone2.wav” is back in your collection.", up=True, max_swipes=10)

    step("search (D-SEED-BROWSE-1): a match narrows the folder, no match says so, Clear resets")
    type_into("Search your collection", "TONE2")  # case-insensitive
    scroll_to(text="1 match in your collection.", up=True, max_swipes=8)
    scroll_to(text="1 of 2 entries match", max_swipes=8)
    next_node_with_desc_prefix("Play tone2.wav", swipes=8)
    if any((n.get("content-desc") or "").startswith("Play tone.wav") for n in nodes()):
        raise AssertionError("Search showed an entry that does not match")
    type_into("Search your collection", "zzqq")
    scroll_to(text="No titles match your search.", up=True, max_swipes=8)
    scroll_to(text="0 of 2 entries match", max_swipes=8)
    tap(next_node_with_desc_prefix("Clear search", swipes=8))
    scroll_to(text="2 in your collection", max_swipes=8)
    next_node_with_desc_prefix("Play tone.wav", swipes=8)

    step("seed: folder access and the entry survive force-stop and relaunch")
    adb("shell", "am", "force-stop", PKG)
    launch()
    open_seed()
    next_node_with_desc_prefix("Rescan ", swipes=4)
    next_node_with_desc_prefix("Play tone.wav", swipes=6)

    step("seed: play from the list; starting Wiltglass takes the audio (G15 #1)")
    tap(next_node_with_desc_prefix("Play tone.wav", swipes=6))
    scroll_to(text="Playing", up=True, max_swipes=8)
    tap(wait_for(desc="Dashboard"))
    library_xy = center(wait_for(desc="Library"))
    tap(scroll_to(desc="Start Wiltglass"))
    time.sleep(2)
    # The playing dashboard never idles for uiautomator: leave it by position.
    adb("shell", "input", "tap", *map(str, library_xy))
    time.sleep(1)
    scroll_to(text="Stopped: Wiltglass or another app took the audio.", up=True, max_swipes=8)

    step("seed: playing media takes the audio from Wiltglass")
    tap(next_node_with_desc_prefix("Play tone.wav", swipes=6))
    scroll_to(text="Playing", up=True, max_swipes=8)
    tap(wait_for(desc="Dashboard"))
    print("  Wiltglass widget after media started:", scroll_to(text="Stopped", max_swipes=8).get("text"))
    open_seed()
    tap(next_node_with_desc_prefix("Stop playback", swipes=6))
    scroll_to(text="Not playing.", up=True, max_swipes=6)

    step("practice (owner): with Play along with music on, Wiltglass mixes over the music")
    tap(wait_for(desc="Dashboard"))
    wg_enter()
    wg_open("Volume")
    tap(wg(desc="Play along with music on"))
    wg(prefix="The click plays over your Blighted Seed music")
    wg_close("Volume")
    wg_home()
    open_seed()
    adb("logcat", "-c", check=False)
    tap(next_node_with_desc_prefix("Play tone.wav", swipes=6))
    scroll_to(text="Playing", up=True, max_swipes=8)
    tap(wait_for(desc="Dashboard"))
    library_xy = center(wait_for(desc="Library"))
    tap(scroll_to(desc="Start Wiltglass"))
    time.sleep(3)
    adb("shell", "input", "tap", *map(str, library_xy))
    time.sleep(1)
    log = adb("logcat", "-d", "-s", "EverwiltWiltglass:V", check=False)
    if "mixing: no audio focus requested" not in log:
        raise AssertionError("Wiltglass did not start in mix mode with practice on")
    if find(nodes(), text="Stopped: Wiltglass or another app took the audio.") is not None:
        raise AssertionError("Practice mode: Wiltglass still stopped the music")
    scroll_to(text="Playing", up=True, max_swipes=8)
    print("   music still playing with the metronome running")
    step("practice: stop both, then turn Play along off again")
    adb("shell", "am", "force-stop", PKG)  # ends both players; the playing dashboard can't be dumped
    launch()
    tap(wait_for(desc="Dashboard", timeout=40))
    wg_enter()
    wg_open("Volume")
    tap(wg(desc="Play along with music off"))
    wg(prefix="Starting the click stops other audio")
    wg_close("Volume")
    wg_home()
    open_seed()

    step("playlists (owner): create, add the entry twice, play as a queue, next track, delete")
    type_into("New playlist name", "Warmup")
    tap(next_node_with_desc_prefix("Create playlist", swipes=4))
    scroll_to(text="Playlist created.", up=True, max_swipes=8)
    for _ in range(2):
        tap(next_node_with_desc_prefix("Add tone.wav to playlist", swipes=8))
        tap(wait_for(desc="Add tone.wav to Warmup"))
        scroll_to(text="Added to “Warmup”.", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Play playlist Warmup", swipes=8))
    scroll_to(text="Track 1 of 2", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Next track", swipes=6))
    scroll_to(text="Track 2 of 2", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Stop playback", swipes=6))
    scroll_to(text="Not playing.", up=True, max_swipes=6)
    step("playlists (C22 #3): an unsaved name is dropped on Close and not restored on reopen")
    tap(next_node_with_desc_prefix("Edit playlist Warmup", swipes=8))
    type_into("Name of playlist Warmup", "Unsaved")
    tap(next_node_with_desc_prefix("Close playlist Warmup", swipes=8))
    tap(next_node_with_desc_prefix("Edit playlist Warmup", swipes=8))
    field = scroll_to(desc="Name of playlist Warmup", max_swipes=8)
    if (field.get("text") or "") != "Warmup":
        raise AssertionError(f"Reopened playlist shows an unsaved name: {field.get('text')!r}")
    step("playlists (D-SEED-BROWSE-1): rename keeps the tracks and their order")
    type_into("Name of playlist Warmup", "Cooldown")
    tap(next_node_with_desc_prefix("Rename playlist Warmup", swipes=8))
    scroll_to(text="Playlist renamed.", up=True, max_swipes=8)
    next_node_with_desc_prefix("Remove track 1, tone.wav, from Cooldown", swipes=8)
    next_node_with_desc_prefix("Remove track 2, tone.wav, from Cooldown", swipes=8)
    tap(next_node_with_desc_prefix("Delete playlist Cooldown", swipes=8))
    tap(wait_for(desc="Confirm delete playlist Cooldown"))
    scroll_to(text="Playlist deleted.", up=True, max_swipes=8)

    step("seed (G16 #6): leaving the app stops playback")
    tap(next_node_with_desc_prefix("Play tone.wav", swipes=6))
    scroll_to(text="Playing", up=True, max_swipes=8)
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    time.sleep(2)
    launch()
    scroll_to(text="Stopped when you left the app.", up=True, max_swipes=8)

    step("seed (G16 #8): process death mid-playback never resumes")
    tap(next_node_with_desc_prefix("Play tone.wav", swipes=6))
    scroll_to(text="Playing", up=True, max_swipes=8)
    adb("shell", "am", "force-stop", PKG)
    launch()
    open_seed()
    next_node_with_desc_prefix("Play tone.wav", swipes=6)
    if find(nodes(), text="Playing") is not None:
        raise AssertionError("Playback resumed after process death")

    step("seed (G18): disconnect keeps the entry; reconnect relinks it without a duplicate")
    tap(next_node_with_desc_prefix("Disconnect ", swipes=6))
    scroll_to(prefix="“Music” disconnected", up=True, max_swipes=6)
    tap(next_node_with_desc_prefix("Reconnect ", swipes=6))
    _, use = wait_any([{"itext": "Use this folder"}], timeout=60)
    tap(use)
    _, allow = wait_any([{"itext": "Allow"}], timeout=30)
    tap(allow)
    # The collection cards (C16) push the summary above the fold: wait for the folder to be
    # connected again, then scroll up to the result line.
    wait_for(desc="Disconnect Music", timeout=30)
    print("  ", scroll_to(prefix="0 added, 2 reconnected", up=True, max_swipes=10).get("text"))

    step("seed: remove the folder from the library (files untouched)")
    tap(next_node_with_desc_prefix("Remove folder ", swipes=6))
    tap(wait_for(desc="Confirm remove folder"))
    wait_for(text="No media yet", timeout=20)
    if "tone.wav" not in adb("shell", "ls", "/sdcard/Music/EverwiltTest", capture=True):
        raise AssertionError("Removing the library folder touched the file")
    check_no_crash()
    tap(wait_for(desc="Dashboard"))


def seed_paging():
    """Show more (D-SEED-BROWSE-1, C22 #2) needs over 100 entries in the collection. Grok's G33
    fixture, moved to its own fresh install at the end of the run: the starting collection can be
    chosen only once, and a 106-row folder would push Archived and the other Seed controls out of
    reach of the earlier steps' scrolling."""
    import struct, tempfile, wave
    step("seed paging (G33): 104 tiny synthetic WAVs beside tone.wav and tone2.wav; fresh install")
    d = tempfile.mkdtemp()
    frames = b"".join(struct.pack("<h", 1000 if i % 2 else -1000) for i in range(80))  # 10 ms at 8 kHz
    names = [f"z{i:03d}.wav" for i in range(1, 105)]  # sort after tone.wav and tone2.wav
    for name in names:
        with wave.open(os.path.join(d, name), "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
            w.writeframes(frames)
    adb("push", *[os.path.join(d, n) for n in names], "/sdcard/Music/EverwiltTest/")
    adb("uninstall", PKG, check=False)
    adb("install", "-r", APK)
    launch()
    wait_for(desc="Dashboard", timeout=60)
    open_seed()
    wait_for(text="No media yet", timeout=20)
    tap(next_node_with_desc_prefix("Add folder to Blighted Seed", swipes=4))
    _, use = wait_any([{"itext": "Use this folder"}], timeout=60)
    tap(use)
    _, allow = wait_any([{"itext": "Allow"}], timeout=30)
    tap(allow)
    print("  ", wait_for(prefix="106 added", timeout=60).get("text"))
    tap(scroll_either(desc="Select all"))
    # 106 "Include" chips sit between Select all and Start: allow for several screens of them.
    tap(next_node_with_desc_prefix("Start my collection", swipes=20))
    tap(wait_for(desc="Confirm start collection"))
    scroll_to(text="Your collection starts with 106 entries.", up=True, max_swipes=8)

    step("seed paging: the first page shows 100 rows, Show 6 more shows the rest")
    t0 = time.time()
    scroll_to(text="Showing 100 of 106 entries.", max_swipes=80)
    print(f"   end of the first page reached in {time.time() - t0:.0f} s")
    absent(desc="Play z099.wav")  # row 101 (tone, tone2, z001-z098 are the first 100)
    tap(scroll_to(desc="Show 6 more from Music", max_swipes=4))
    scroll_to(desc="Play z104.wav", max_swipes=10)
    absent(prefix="Showing ")

    step("seed paging: a new search starts again from one page; Clear does too")
    scroll_to(desc="Search your collection", up=True, max_swipes=80)
    type_into("Search your collection", "z")  # the 104 z files; neither tone matches
    scroll_to(text="104 matches in your collection.", up=True, max_swipes=8)
    scroll_to(text="104 of 106 entries match", max_swipes=8)
    scroll_to(text="Showing 100 of 104 matching entries.", max_swipes=80)
    scroll_to(desc="Show 4 more from Music", max_swipes=4)
    tap(scroll_to(desc="Clear search", up=True, max_swipes=80))
    scroll_to(text="Showing 100 of 106 entries.", max_swipes=80)
    print(f"   paging checks took {time.time() - t0:.0f} s")
    check_no_crash()
    tap(wait_for(desc="Dashboard"))


def opening():
    """The grimoire opening (C12b contract, Grok G20): CI disables animations, so turn them on for this step."""
    scales = ("window_animation_scale", "transition_animation_scale", "animator_duration_scale")
    for k in scales:
        adb("shell", "settings", "put", "global", k, "1")
    try:
        step("opening: cold start with animations plays the opening, then the Dashboard works")
        adb("shell", "am", "force-stop", PKG)
        adb("logcat", "-c", check=False)
        launch()
        deadline = time.time() + 30
        while "[everwilt] opening started" not in adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False):
            if time.time() > deadline:
                break
            time.sleep(0.1)
        shot("opening-1")  # owner saw no book on device: look at what is actually drawn
        shot("opening-2")
        wait_for(desc="Calendar", timeout=30)  # tabs stay hidden from accessibility until the opening ends
        log = adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False)
        line = next((l for l in log.splitlines() if "[everwilt] opening" in l), "")
        print("  ", line.strip()[-80:])
        if "[everwilt] opening played" not in log and "[everwilt] opening skipped: tapped" not in log:
            raise AssertionError(f"Opening did not play on a cold start with animations on: {line!r}")
        step("opening: warm resume does not replay it")
        adb("logcat", "-c", check=False)
        adb("shell", "input", "keyevent", "KEYCODE_HOME")
        time.sleep(1)
        launch()
        wait_for(desc="Calendar", timeout=15)
        if "[everwilt] opening" in adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False):
            raise AssertionError("Opening replayed on a warm resume")
        step("opening: Home mid-animation skips it; it never resumes")
        adb("shell", "am", "force-stop", PKG)
        adb("logcat", "-c", check=False)
        launch()
        deadline = time.time() + 30
        while "[everwilt] opening started" not in adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False):
            if time.time() > deadline:
                raise AssertionError("Opening never started on a cold start with animations on")
            time.sleep(0.2)
        adb("shell", "input", "keyevent", "KEYCODE_HOME")
        time.sleep(1)
        launch()
        wait_for(desc="Calendar", timeout=30)
        log = adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False)
        if "[everwilt] opening skipped: app left the screen" not in log and "[everwilt] opening played" not in log:
            raise AssertionError("Opening did not end when the app left the screen")
        if log.count("[everwilt] opening started") != 1:
            raise AssertionError("Opening resumed or replayed after Home mid-animation")
        check_no_crash()
        tap(wait_for(desc="Dashboard"))
    finally:
        for k in scales:
            adb("shell", "settings", "put", "global", k, "0")


def opening_setting():
    """Owner setting: Always plays even with the phone's animations off (CI default); Off never plays."""
    def logs():
        return adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False)

    def cold():
        adb("shell", "am", "force-stop", PKG)
        adb("logcat", "-c", check=False)
        launch()
        wait_for(desc="Calendar", timeout=40)

    def choose(label):
        tap(wait_for(desc="Settings"))
        tap(scroll_to(desc=f"Book opening {label}", max_swipes=12))
        time.sleep(0.5)

    step("opening setting: Always plays with phone animations off")
    choose("always")
    cold()
    if "[everwilt] opening started" not in logs():
        raise AssertionError("Book opening 'Always' did not play with animations off")
    step("opening setting: Off never plays")
    choose("off")
    cold()
    time.sleep(1)
    if "[everwilt] opening" in logs():
        raise AssertionError("Book opening 'Off' still ran")
    step("opening setting: back to Follow phone")
    choose("follow phone")
    tap(wait_for(desc="Dashboard"))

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
    wait_for(text="Nothing today")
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

    calendar_create()
    library_create()
    backup_and_restore()
    calendar_check_restored()
    library_check_restored()
    wiltglass()
    app_lock()
    opening()
    opening_setting()
    seed_media()
    seed_paging()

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
            print("visible on failure (accessibility tree; screenshots may be blocked by FLAG_SECURE):", visible_texts())
            print(adb("logcat", "-d", "-s", "ReactNativeJS:V", "AndroidRuntime:E", "EverwiltWiltglass:V", "AudioTrack:V", "AudioFlinger:W", check=False)[-12000:])
            shot("99-failure")
            print(adb("logcat", "-d", "-t", "300", check=False)[-8000:])
        except Exception as e:  # noqa: BLE001
            print(f"(could not capture failure diagnostics: {e})")
        raise

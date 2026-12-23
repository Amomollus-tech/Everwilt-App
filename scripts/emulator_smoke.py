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
    tap(scroll_to(desc=desc))
    time.sleep(0.5)
    adb("shell", "input", "keyevent", "KEYCODE_MOVE_END")
    adb("shell", "input", "keyevent", *(["67"] * 40))  # clear
    adb("shell", "input", "text", value)
    hide_keyboard()


PASSPHRASE = "garden-ledger-2026"
LOCK_PASS = "lockpass42"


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


def wiltglass():
    step("wiltglass: open from dashboard widget, start, beats advance")
    tap(wait_for(desc="Dashboard"))
    tap(scroll_to(desc="Open Wiltglass"))
    wait_for(text="Digital Wiltglass")
    # While the trace animates the UI is never idle, so uiautomator can't dump it.
    # Start/Pause/Resume share one slot: remember it, act by position, verify when paused.
    start = scroll_to(desc="Start")
    sx, sy = center(start)
    adb("logcat", "-c", check=False)
    tap(start)
    time.sleep(6)
    shot("05-wiltglass-playing")  # C15: beat indicator on its dark glass over the paper page
    log = adb("logcat", "-d", "-s", "ReactNativeJS:V", "EverwiltWiltglass:V", check=False)
    if "wiltglass start resolved" not in log:
        raise AssertionError("Engine start did not resolve")
    stats = [l.split("EverwiltWiltglass: ", 1)[-1] for l in log.splitlines() if "stats written=" in l]
    print("  engine:", stats[-1] if stats else "(no stats yet)")
    step("wiltglass: pause (by position), verify counts while idle")
    adb("shell", "input", "tap", str(sx), str(sy))
    wait_for(desc="Resume", timeout=20)
    elapsed = find(nodes(), prefix="Elapsed ")
    if elapsed is None or "(paused)" not in (elapsed.get("text") or ""):
        raise AssertionError(f"Expected paused state, saw {elapsed.get('text') if elapsed is not None else None!r}")
    print("  ", elapsed.get("text"))
    n = scroll_to(prefix="Beats this session: ", max_swipes=10)
    text = n.get("text")
    print("  ", text)
    report_wiltglass_perf()
    beats = int(re.search(r"Beats this session: (\d+)", text).group(1))
    if beats < 8:
        raise AssertionError(f"Expected at least 8 beats after ~6 s at 120 BPM, got {beats}")
    step("wiltglass: resume, then stop")
    resume = scroll_to(up=True, desc="Resume", max_swipes=10)
    rx, ry = center(resume)
    stop_node = find(nodes(), desc="Stop")
    tap(resume)
    time.sleep(2)
    adb("shell", "input", "tap", *map(str, center(stop_node)))
    wait_for(desc="Start", timeout=20)
    check_no_crash()
    step("wiltglass: quarter triplet disables odd beats (C6 DM04)")
    tap(scroll_to(desc="Quarter triplet (2 beats)"))
    node = scroll_to(desc="3 beats per bar, unavailable with the quarter triplet", up=True, max_swipes=10)
    if node.get("enabled") == "true":
        raise AssertionError("Odd beat count should be disabled with the quarter triplet")
    tap(node)  # disabled: must not change the selection
    if find(nodes(), desc="4 beats per bar") is None:
        raise AssertionError("Beat selection changed or 4 beats is not offered")
    tap(scroll_to(desc="Quarter"))
    if find(nodes(), desc="3 beats per bar") is None:
        raise AssertionError("Odd beats not re-enabled after leaving the quarter triplet")
    step("wiltglass: C16-H sounds: heartbeat beat sound, brass accent at 80%, preview, play")
    tap(scroll_to(desc="Beat sound Heartbeat", max_swipes=10))
    adb("logcat", "-c", check=False)
    tap(scroll_to(desc="Preview beat sound", max_swipes=6))
    time.sleep(1.5)
    tap(scroll_to(desc="Accent sound Brass strike", max_swipes=8))
    tap(scroll_to(desc="Accent softer", max_swipes=6))
    tap(scroll_to(desc="Accent softer", max_swipes=2))
    scroll_to(text="Accent intensity 80%", up=True, max_swipes=4)
    tap(scroll_to(desc="Preview accent", max_swipes=4))
    time.sleep(1.5)
    log = adb("logcat", "-d", "-s", "EverwiltWiltglass:V", check=False)
    if "preview tone=heartbeat accent=false" not in log or "preview tone=brass accent=true" not in log:
        raise AssertionError("Sound previews did not play:\n" + log[-2000:])
    shot("07-wiltglass-sounds")
    start = scroll_to(desc="Start", up=True, max_swipes=16)
    adb("logcat", "-c", check=False)
    tap(start)
    time.sleep(4)
    adb("shell", "input", "tap", *map(str, center(start)))  # Pause sits where Start was
    wait_for(desc="Resume", timeout=20)
    log = adb("logcat", "-d", "-s", "EverwiltWiltglass:V", check=False)
    if "tone=heartbeat accent=brass@0.8" not in log:
        raise AssertionError("Engine did not start with the chosen sounds:\n" + log[-2000:])
    n = scroll_to(prefix="Beats this session: ", max_swipes=16)
    beats = int(re.search(r"Beats this session: (\d+)", n.get("text")).group(1))
    print("  heartbeat session beats:", beats)
    if beats < 5:
        raise AssertionError(f"Expected at least 5 beats after ~4 s at 120 BPM with the heartbeat, got {beats}")
    tap(scroll_to(desc="Stop", up=True, max_swipes=16))
    wait_for(desc="Start", timeout=20)
    check_no_crash()
    step("wiltglass: save a preset, change tempo, load the preset (C9/C10)")
    tap(scroll_to(desc="Save as preset", max_swipes=12))
    type_into("Preset name", "Focus")
    tap(scroll_to(desc="Save preset"))
    wait_for(text="Preset saved.", timeout=10)
    type_into("Tempo", "90")
    tap(scroll_to(desc="Apply tempo"))
    wait_for(prefix="Tempo 90", timeout=10)
    tap(scroll_to(desc="Load preset Focus"))
    wait_for(prefix="Tempo 120", timeout=10)
    check_no_crash()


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
    """Blighted Seed (C11 slices 1-4, G15/G16/G18, G33 paging) through the real Library screen."""
    import struct, tempfile, wave
    step("seed: synthetic 30 s tone + 104 tiny WAVs in Music; add the folder from Library -> Blighted Seed")
    tmp = os.path.join(tempfile.mkdtemp(), "tone.wav")
    with wave.open(tmp, "wb") as w:  # 30 s square-ish tone at 8 kHz, synthetic
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b"".join(struct.pack("<h", 3000 if (i // 9) % 2 else -3000) for i in range(240000)))
    adb("shell", "mkdir", "-p", "/sdcard/Music/EverwiltTest")
    adb("push", tmp, "/sdcard/Music/EverwiltTest/tone.wav")
    # 104 tiny WAVs named zNNN.wav so they sort after tone.wav (G33)
    tiny_dir = tempfile.mkdtemp()
    for i in range(1, 105):
        tiny = os.path.join(tiny_dir, f"z{i:03d}.wav")
        with wave.open(tiny, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
            w.writeframes(struct.pack("<h", 0))  # 1 sample, minimal size
        adb("push", tiny, f"/sdcard/Music/EverwiltTest/z{i:03d}.wav")
    open_seed()
    wait_for(text="No media yet", timeout=20)
    tap(next_node_with_desc_prefix("Add folder to Blighted Seed", swipes=4))
    _, use = wait_any([{"itext": "Use this folder"}], timeout=60)
    tap(use)
    _, allow = wait_any([{"itext": "Allow"}], timeout=30)
    tap(allow)
    print("  ", wait_for(prefix="105 added", timeout=60).get("text"))

    step("collection (G33): Select all to start with 105; assert page at 100, Show more, search resets page")
    tap(next_node_with_desc_prefix("Select all", swipes=6))
    tap(next_node_with_desc_prefix("Start my collection", swipes=6))
    tap(wait_for(desc="Confirm start collection"))
    scroll_to(text="Your collection starts with 105 entries.", up=True, max_swipes=8)
    scroll_to(text="Showing 100 of 105", max_swipes=8)
    t0 = time.time()
    tap(next_node_with_desc_prefix("Show more", swipes=4))
    scroll_to(text="Showing 105 of 105", max_swipes=8)
    print(f"  Show more + dump of 105 took ~{time.time() - t0:.1f}s")
    # search resets the page
    type_into("Search your collection", "z001")
    scroll_to(text="1 match in your collection.", up=True, max_swipes=8)
    if find(nodes(), text="Showing 100 of 105") is not None:
        raise AssertionError("Search did not reset the page")
    tap(next_node_with_desc_prefix("Clear search", swipes=4))
    scroll_to(text="105 in your collection", max_swipes=8)
    next_node_with_desc_prefix("Play tone.wav", swipes=8)

    step("collection (C16-C prep): push tone2.wav and Rescan so it is found later and starts locked")
    adb("push", tmp, "/sdcard/Music/EverwiltTest/tone2.wav")
    tap(next_node_with_desc_prefix("Rescan ", swipes=4))
    print("  ", wait_for(prefix="1 added", timeout=30).get("text"))

    step("collection (C16-C): Discover offers the locked file; choosing it unlocks it once")
    tap(next_node_with_desc_prefix("Discover new media", swipes=8))
    tap(next_node_with_desc_prefix("Choose tone2.wav", swipes=8))
    scroll_to(text="\u201ctone2.wav\u201d is now in your collection.", up=True, max_swipes=8)
    shot("06-seed-collection")
    next_node_with_desc_prefix("Play tone2.wav", swipes=8)
    scroll_to(prefix="Nothing can be discovered right now", up=True, max_swipes=8)

    step("collection (C16-E): archive hides it, restore brings it back")
    tap(next_node_with_desc_prefix("Archive tone2.wav", swipes=8))
    scroll_to(prefix="\u201ctone2.wav\u201d archived.", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Show archived", swipes=10))
    tap(next_node_with_desc_prefix("Restore tone2.wav", swipes=10))
    scroll_to(text="\u201ctone2.wav\u201d is back in your collection.", up=True, max_swipes=10)

    step("search (D-SEED-BROWSE-1): a match narrows the folder, no match says so, Clear resets")
    type_into("Search your collection", "TONE2")  # case-insensitive
    scroll_to(text="1 match in your collection.", up=True, max_swipes=8)
    scroll_to(text="1 of 106 in your collection match", max_swipes=8)
    next_node_with_desc_prefix("Play tone2.wav", swipes=8)
    if any((n.get("content-desc") or "").startswith("Play tone.wav") for n in nodes()):
        raise AssertionError("Search showed an entry that does not match")
    type_into("Search your collection", "zzqq")
    scroll_to(text="No matches in your collection.", up=True, max_swipes=8)
    scroll_to(text="0 of 106 in your collection match", max_swipes=8)
    tap(next_node_with_desc_prefix("Clear search", swipes=8))
    scroll_to(text="106 in your collection", max_swipes=8)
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
    tap(scroll_to(desc="Open Wiltglass"))
    wait_for(text="Digital Wiltglass")
    scroll_to(text="Stopped when you left the app.", up=True, max_swipes=8)
    tap(wait_for(desc="Back to dashboard"))

    step("seed: playing media takes the audio from Wiltglass")
    tap(next_node_with_desc_prefix("Play tone.wav", swipes=6))
    scroll_to(text="Playing", up=True, max_swipes=8)
    tap(wait_for(desc="Dashboard"))
    tap(scroll_to(desc="Open Wiltglass"))
    wait_for(text="Digital Wiltglass")
    scroll_to(text="Not playing.", up=True, max_swipes=6)

    step("playlists (owner): create, add the entry twice, play as a queue, next track, delete")
    open_seed()
    type_into("New playlist name", "Warmup")
    tap(next_node_with_desc_prefix("Create playlist", swipes=4))
    for _ in range(2):
        tap(next_node_with_desc_prefix("Add tone.wav to playlist", swipes=8))
        tap(wait_for(desc="Add tone.wav to Warmup"))
    tap(next_node_with_desc_prefix("Play playlist Warmup", swipes=8))
    scroll_to(text="Track 1 of 2", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Next track", swipes=4))
    scroll_to(text="Track 2 of 2", up=True, max_swipes=8)
    tap(next_node_with_desc_prefix("Stop", swipes=4))
    scroll_to(text="Not playing.", up=True, max_swipes=6)

    step("playlists (D-SEED-BROWSE-1): rename keeps the tracks and their order")
    tap(next_node_with_desc_prefix("Edit playlist Warmup", swipes=8))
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
    scroll_to(prefix="\u201cMusic\u201d disconnected", up=True, max_swipes=6)
    tap(next_node_with_desc_prefix("Reconnect ", swipes=6))
    _, use = wait_any([{"itext": "Use this folder"}], timeout=60)
    tap(use)
    _, allow = wait_any([{"itext": "Allow"}], timeout=30)
    tap(allow)
    # The collection cards (C16) push the summary above the fold: wait for the folder to be
    # connected again, then scroll up to the result line.
    wait_for(desc="Disconnect Music", timeout=30)
    print("  ", scroll_to(prefix="0 added, 106 reconnected", up=True, max_swipes=10).get("text"))

    step("seed: remove the folder from the library (files untouched)")
    tap(next_node_with_desc_prefix("Remove folder ", swipes=6))
    tap(wait_for(desc="Confirm remove folder"))
    wait_for(text="No media yet", timeout=20)
    if "tone.wav" not in adb("shell", "ls", "/sdcard/Music/EverwiltTest", capture=True):
        raise AssertionError("Removing the library folder touched the file")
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
        if "[everwilt] opening" in adb("logcat", "-d", "-s", "ReactNativeJS:I", check=False):
            raise AssertionError("Opening resumed after Home mid-animation")
    finally:
        for k in scales:
            adb("shell", "settings", "put", "global", k, "0")


def check_no_crash():
    log = adb("logcat", "-d", "-s", "AndroidRuntime:E", check=False)
    if "FATAL EXCEPTION" in log and PKG in log:
        raise AssertionError("App crashed:\n" + log[-4000:])


def step(name):
    print(f"\n=== {name} ===", flush=True)


def main():
    step("install")
    adb("install", "-r", "-g", APK)
    if LEGACY:
        step("legacy upgrade: install plaintext build, save a preference, upgrade in place")
        adb("install", "-r", "-g", LEGACY)
        launch()
        wait_for(text="Agenda", timeout=60)
        tap(wait_for(desc="Settings"))
        tap(scroll_to(desc="Hide Overview"))
        scroll_to(text="Overview (hidden)", up=True)
        adb("shell", "am", "force-stop", PKG)
        adb("install", "-r", "-g", APK)
        launch()
        wait_for(text="Agenda", timeout=60)
        absent(text="Overview")
        check_no_crash()
        adb("shell", "pm", "clear", PKG)
    launch()
    wait_for(text="Agenda", timeout=60)
    shot("01-dashboard")
    tap(wait_for(desc="Settings"))
    tap(scroll_to(desc="Hide Overview"))
    scroll_to(text="Overview (hidden)", up=True)
    adb("shell", "am", "force-stop", PKG)
    launch()
    wait_for(text="Agenda", timeout=60)
    absent(text="Overview")
    check_no_crash()
    shot("02-settings-hidden")
    tap(wait_for(desc="Settings"))
    tap(scroll_to(desc="Show Overview", up=True))
    time.sleep(1)
    wait_any([{"text": "Overview"}], timeout=10)
    shot("03-settings-shown")
    calendar_create()
    library_create()
    backup_and_restore()
    library_check_restored()
    calendar_check_restored()
    wiltglass()
    seed_media()
    opening()
    step("back: Android back from Dashboard exits")
    tap(wait_for(desc="Dashboard"))
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(2)
    if resumed_package() == PKG:
        raise AssertionError("Back from Dashboard did not exit")
    check_no_crash()
    print("\nSMOKE PASS")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"SMOKE FAIL: {e}")
        raise

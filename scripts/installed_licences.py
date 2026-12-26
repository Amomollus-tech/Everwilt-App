#!/usr/bin/env python3
"""Copy the licence texts of two native components from the files the build itself used:
SQLCipher's, from the source expo-sqlite vendors, and LLVM libc++'s, from the toolchain
NOTICE of the NDK whose libc++_shared.so the APK ships.

Standard library only; no network. Runs in CI after the APK is built.

  python3 scripts/installed_licences.py --apk APK --sqlcipher DIR --expo-sqlite-package FILE \\
        --ndk-root DIR --out FILE

SQLCipher: DIR/sqlite3.c must have exactly one "Begin file sqlcipher.c" marker, followed by
a /* ... */ comment naming ZETETIC LLC and the redistribution conditions; that comment, with
its "**" prefixes removed, is the text. Its version is CIPHER_VERSION_NUMBER in the same file.

libc++: for each ABI in ABIS, the GNU build ID of lib/<abi>/libc++_shared.so in the APK
(stripping keeps it) must equal the build ID of the libc++_shared.so in exactly one NDK's
sysroot under --ndk-root, the same NDK for every ABI. From that NDK's
toolchains/llvm/prebuilt/linux-x86_64/NOTICE, the blocks of libc++ and libc++abi are the
text. The NOTICE is LLVM's per-project LICENSE.TXT files one after another, each starting
with the three lines

  ==============================================================================
  The LLVM Project is under the Apache License v2.0 with LLVM Exceptions:
  ==============================================================================

so a block runs from one such start to the next. The block of libc++ is the one saying
"The libc++ library is dual licensed", likewise libc++abi; each must occur in exactly one
block, and a block longer than MAX_BLOCK lines is an error (it would run past its licence).

FILE gets one entry per component, in the format of docs/notices/static-licence-texts.txt:

  ===== <component> <version>: npm/expo-sqlite@<version>/<path> or ndk/<libcxx|libcxxabi>@<rev>/<path>
  <text>

Exit status: 0 ok, 1 an input doesn't have what is described above, 2 bad arguments or an
unreadable file.
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import zipfile
from pathlib import Path

ABIS = {"arm64-v8a": "aarch64-linux-android", "x86_64": "x86_64-linux-android"}
NOTICE = Path("toolchains") / "llvm" / "prebuilt" / "linux-x86_64" / "NOTICE"
RULE = "=" * 78
LLVM_START = "The LLVM Project is under the Apache License v2.0 with LLVM Exceptions:"
LIBRARIES = [("libc++", "libcxx", "The libc++ library is dual licensed"),
             ("libc++abi", "libcxxabi", "The libc++abi library is dual licensed")]
MAX_BLOCK = 400
SQLCIPHER_BEGIN = re.compile(r"^/\*+ Begin file sqlcipher\.c \*+/$")
CIPHER_VERSION = re.compile(r"^#define +CIPHER_VERSION_NUMBER +(\S+)\s*$")
HEADER = ("# Licence texts of native components, copied by scripts/installed_licences.py from the\n"
          "# files the build used (the SQLCipher source expo-sqlite vendors; the toolchain NOTICE of\n"
          "# the NDK whose libc++_shared.so the APK ships). Generated in CI; do not edit by hand.")


class InputError(Exception):
    pass


def build_id(data: bytes) -> str | None:
    """The GNU build ID (hex) of an ELF file, from its PT_NOTE segments or SHT_NOTE sections."""
    if data[:4] != b"\x7fELF":
        raise InputError("not an ELF file")
    if data[4] != 2 or data[5] != 1:
        raise InputError("only 64-bit little-endian ELF files are read")
    phoff, shoff = struct.unpack_from("<QQ", data, 0x20)
    phentsize, phnum, shentsize, shnum = struct.unpack_from("<HHHH", data, 0x36)
    spans = []
    for i in range(phnum):
        p_type, _, p_offset, _, _, p_filesz = struct.unpack_from("<IIQQQQ", data, phoff + i * phentsize)
        if p_type == 4:  # PT_NOTE
            spans.append((p_offset, p_filesz))
    for i in range(shnum):
        _, sh_type, _, _, sh_offset, sh_size = struct.unpack_from("<IIQQQQ", data, shoff + i * shentsize)
        if sh_type == 7:  # SHT_NOTE
            spans.append((sh_offset, sh_size))
    for off, size in spans:
        pos, end = off, min(off + size, len(data))
        while pos + 12 <= end:
            namesz, descsz, ntype = struct.unpack_from("<III", data, pos)
            name_at = pos + 12
            desc_at = name_at + ((namesz + 3) & ~3)
            if desc_at + descsz > end:
                break
            if ntype == 3 and data[name_at:name_at + namesz] == b"GNU\x00":  # NT_GNU_BUILD_ID
                return data[desc_at:desc_at + descsz].hex()
            pos = desc_at + ((descsz + 3) & ~3)
    return None


def sqlcipher_text(source: Path) -> tuple[str, str, int, int]:
    """(version, text, first line, last line) of SQLCipher's licence comment in sqlite3.c."""
    lines = source.read_text(encoding="utf-8", errors="replace").splitlines()
    begins = [i for i, ln in enumerate(lines) if SQLCIPHER_BEGIN.match(ln)]
    if len(begins) != 1:
        raise InputError(f"{source}: {len(begins)} 'Begin file sqlcipher.c' markers, expected 1")
    start = begins[0] + 1
    if start >= len(lines) or lines[start].strip() != "/*":
        raise InputError(f"{source}: no comment right after 'Begin file sqlcipher.c'")
    try:
        end = next(i for i in range(start + 1, len(lines)) if lines[i].strip() == "*/")
    except StopIteration:
        raise InputError(f"{source}: SQLCipher's comment is not closed") from None
    body = []
    for ln in lines[start + 1:end]:
        if not ln.startswith("**"):
            raise InputError(f"{source}:{start + 2 + len(body)}: comment line without '**'")
        body.append(ln[3:] if ln.startswith("** ") else ln[2:])
    text = "\n".join(body).strip("\n")
    for phrase in ("ZETETIC LLC", "Redistribution and use in source and binary forms"):
        if phrase not in text:
            raise InputError(f"{source}: SQLCipher's comment doesn't say {phrase!r}")
    versions = {m[1] for ln in lines if (m := CIPHER_VERSION.match(ln))}
    if len(versions) != 1:
        raise InputError(f"{source}: CIPHER_VERSION_NUMBER defined as {sorted(versions) or 'nothing'}")
    return versions.pop(), text, start + 1, end + 1


def apk_ids(apk: Path) -> dict[str, str]:
    out = {}
    with zipfile.ZipFile(apk) as z:
        for abi in ABIS:
            name = f"lib/{abi}/libc++_shared.so"
            try:
                data = z.read(name)
            except KeyError:
                raise InputError(f"{apk} has no {name}") from None
            bid = build_id(data)
            if bid is None:
                raise InputError(f"{apk}: {name} has no build ID")
            out[abi] = bid
    return out


def matching_ndk(ndk_root: Path, ids: dict[str, str]) -> Path:
    """The one NDK under ndk_root whose sysroot libc++_shared.so has the APK's build ID, per ABI."""
    found: dict[str, list[Path]] = {}
    for abi, triple in ABIS.items():
        found[abi] = []
        for so in sorted(ndk_root.glob(f"*/toolchains/llvm/prebuilt/*/sysroot/usr/lib/{triple}/libc++_shared.so")):
            if build_id(so.read_bytes()) == ids[abi]:
                found[abi].append(so.relative_to(ndk_root).parts[0])
        if len(found[abi]) != 1:
            raise InputError(f"{abi}: {len(found[abi])} NDKs under {ndk_root} have the APK's "
                             f"libc++_shared.so (build ID {ids[abi]}): {found[abi]}")
    revs = {v[0] for v in found.values()}
    if len(revs) != 1:
        raise InputError(f"the ABIs' libc++_shared.so come from different NDKs: {found}")
    return ndk_root / revs.pop()


def llvm_blocks(notice: Path) -> list[tuple[str, str, int, int, str]]:
    """(library, key, first line, last line, text) for each of LIBRARIES in an NDK's LLVM NOTICE."""
    lines = notice.read_text(encoding="utf-8", errors="replace").splitlines()
    starts = [i for i in range(len(lines) - 2)
              if lines[i] == RULE and lines[i + 1] == LLVM_START and lines[i + 2] == RULE]
    if not starts:
        raise InputError(f"{notice}: no block starting {LLVM_START!r}")
    bounds = list(zip(starts, starts[1:] + [len(lines)]))
    out = []
    for lib, key, phrase in LIBRARIES:
        hits = [(a, b) for a, b in bounds if any(phrase in ln for ln in lines[a:b])]
        if len(hits) != 1:
            raise InputError(f"{notice}: {len(hits)} blocks say {phrase!r}, expected 1")
        a, b = hits[0]
        while b > a and not lines[b - 1].strip():
            b -= 1
        if b - a > MAX_BLOCK:
            raise InputError(f"{notice}: the {lib} block (lines {a + 1}-{b}) is longer than "
                             f"{MAX_BLOCK} lines; it may run past its licence")
        out.append((lib, key, a + 1, b, "\n".join(lines[a:b])))
    return out


def collect(apk: Path, sqlcipher: Path, package: Path, ndk_root: Path) -> str:
    expo_version = json.loads(package.read_text(encoding="utf-8"))["version"]
    version, text, first, last = sqlcipher_text(sqlcipher / "sqlite3.c")
    parts = [HEADER,
             f"===== SQLCipher {version}: npm/expo-sqlite@{expo_version}/vendor/sqlcipher/sqlite3.c",
             f"(lines {first}-{last} of the file, the comment opening SQLCipher's code)",
             "", text, ""]
    ndk = matching_ndk(ndk_root, apk_ids(apk))
    rev = ndk.name
    for lib, key, a, b, block in llvm_blocks(ndk / NOTICE):
        parts += [f"===== LLVM {lib} {rev}: ndk/{key}@{rev}/{NOTICE.as_posix()}",
                  f"(lines {a}-{b} of the file)", "", block, ""]
    return "\n".join(parts)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apk", type=Path, required=True)
    ap.add_argument("--sqlcipher", type=Path, required=True, help="expo-sqlite's vendor/sqlcipher folder")
    ap.add_argument("--expo-sqlite-package", type=Path, required=True, help="expo-sqlite's package.json")
    ap.add_argument("--ndk-root", type=Path, required=True, help="the folder holding the installed NDKs")
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args(argv)
    try:
        text = collect(args.apk, args.sqlcipher, args.expo_sqlite_package, args.ndk_root)
    except InputError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, struct.error, zipfile.BadZipFile) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    args.out.write_text(text, encoding="utf-8")
    print(f"Wrote {args.out} ({text.count(chr(10) + '===== ')} texts)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

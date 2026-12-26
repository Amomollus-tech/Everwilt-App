"""Tests for scripts/installed_licences.py (standard library only, stub files)."""

import contextlib
import importlib.util
import io
import json
import struct
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("installed_licences", REPO / "scripts" / "installed_licences.py")
il = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(il)
_gspec = importlib.util.spec_from_file_location("generate_notices", REPO / "scripts" / "generate_notices.py")
gn = importlib.util.module_from_spec(_gspec)
_gspec.loader.exec_module(gn)


def elf(build_id: bytes | None, in_section: bool = False, pad: bytes = b"") -> bytes:
    """A minimal 64-bit little-endian ELF file with the build ID in a PT_NOTE segment, or only in
    a SHT_NOTE section (in_section), or none."""
    note = b""
    if build_id is not None:
        note = struct.pack("<III", 4, len(build_id), 3) + b"GNU\x00" + build_id
        note += b"\x00" * (-len(note) % 4)
    other = struct.pack("<III", 4, 4, 1) + b"GNU\x00" + b"\x01\x02\x03\x04"  # an ABI tag note first
    notes = other + note
    ehsize, phentsize, shentsize = 64, 56, 64
    phnum, shnum = (0, 1) if in_section else (1, 0)
    phoff = ehsize if phnum else 0
    data_at = ehsize + phnum * phentsize
    shoff = data_at + len(notes) + len(pad) if shnum else 0
    hdr = b"\x7fELF" + bytes([2, 1, 1, 0]) + b"\x00" * 8
    hdr += struct.pack("<HHIQQQIHHHHHH", 3, 183, 1, 0, phoff, shoff, 0, ehsize, phentsize, phnum,
                       shentsize, shnum, 0)
    out = hdr
    if phnum:
        out += struct.pack("<IIQQQQQQ", 4, 4, data_at, 0, 0, len(notes), len(notes), 4)
    out += notes + pad
    if shnum:
        out += struct.pack("<IIQQQQIIQQ", 0, 7, 2, 0, data_at, len(notes), 0, 0, 4, 0)
    return out


SQLITE = """/******************************************************************************
** This file is an amalgamation of many separate C source files from SQLite
**    LICENSE.md
*/
#define SQLITE_VERSION        "3.49.1"
/************** End of memjournal.c ******************************************/
/************** Begin file sqlcipher.c ***************************************/
/*
** SQLCipher
** http://zetetic.net
**
** Copyright (c) 2008-2024, ZETETIC LLC
** All rights reserved.
**
** Redistribution and use in source and binary forms, with or without
** modification, are permitted provided that the following conditions are met:
**     * Redistributions of source code must retain the above copyright
**       notice, this list of conditions and the following disclaimer.
**
*/
/* BEGIN SQLCIPHER */
#define CIPHER_VERSION_NUMBER 4.7.0
#define CIPHER_VERSION_BUILD community
"""


def llvm_block(body: str, filler: int = 5) -> str:
    return "\n".join([il.RULE, il.LLVM_START, il.RULE, "", "    Apache License", *["x"] * filler,
                      il.RULE, body, il.RULE, ""])


NOTICE = (llvm_block("The LLVM Project ...") + llvm_block("The compiler_rt library is dual licensed under")
          + llvm_block("The libc++ library is dual licensed under both the University of Illinois")
          + llvm_block("The libc++abi library is dual licensed under both the University of Illinois")
          + "\n\n")

ID_ARM = bytes.fromhex("6783a7f3a0d9c67c55a74cadc441ed55aaa493da")
ID_X86 = bytes.fromhex("734ab2eaa203afbb89147d313e46146617bd1a2c")


class Tree:
    def __init__(self, root: Path, notice: str = NOTICE, sqlite: str = SQLITE, apk_ids=(ID_ARM, ID_X86),
                 ndks=None):
        self.root = root
        self.apk = root / "app.apk"
        with zipfile.ZipFile(self.apk, "w") as z:
            for abi, bid in zip(il.ABIS, apk_ids):
                if bid is not None:
                    z.writestr(f"lib/{abi}/libc++_shared.so", elf(bid))
        self.vendor = root / "node_modules" / "expo-sqlite" / "vendor" / "sqlcipher"
        self.vendor.mkdir(parents=True)
        (self.vendor / "sqlite3.c").write_text(sqlite, encoding="utf-8")
        self.package = root / "node_modules" / "expo-sqlite" / "package.json"
        self.package.write_text(json.dumps({"name": "expo-sqlite", "version": "16.0.10"}), encoding="utf-8")
        self.ndk = root / "ndk"
        ndks = ndks if ndks is not None else {
            "27.0.12077973": (b"\xaa" * 20, b"\xbb" * 20),
            "27.1.12297006": (ID_ARM, ID_X86),
        }
        for rev, ids in ndks.items():
            base = self.ndk / rev / "toolchains" / "llvm" / "prebuilt" / "linux-x86_64"
            for triple, bid in zip(il.ABIS.values(), ids):
                d = base / "sysroot" / "usr" / "lib" / triple
                d.mkdir(parents=True)
                # The sysroot copy is unstripped: other bytes, same build ID.
                (d / "libc++_shared.so").write_bytes(elf(bid, pad=b"debug info"))
            (base / "NOTICE").write_text(notice, encoding="utf-8")
        self.out = root / "out.txt"

    def run(self) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = il.main(["--apk", str(self.apk), "--sqlcipher", str(self.vendor),
                            "--expo-sqlite-package", str(self.package), "--ndk-root", str(self.ndk),
                            "--out", str(self.out)])
        return code, out.getvalue(), err.getvalue()


class BuildIdTest(unittest.TestCase):
    def test_segment_and_section(self):
        self.assertEqual(il.build_id(elf(ID_ARM)), ID_ARM.hex())
        self.assertEqual(il.build_id(elf(ID_ARM, in_section=True)), ID_ARM.hex())
        self.assertIsNone(il.build_id(elf(None)))

    def test_not_elf(self):
        with self.assertRaises(il.InputError):
            il.build_id(b"PK\x03\x04" + b"\x00" * 60)
        with self.assertRaises(il.InputError):
            il.build_id(b"\x7fELF" + bytes([1, 1]) + b"\x00" * 58)


class CollectTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_good_tree(self):
        t = Tree(self.root)
        code, out, err = t.run()
        self.assertEqual(code, 0, err)
        self.assertIn("(3 texts)", out)
        text = t.out.read_text(encoding="utf-8")
        texts = gn.parse_static_texts(text)
        self.assertEqual(sorted(texts), [
            "ndk/libcxx@27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/NOTICE",
            "ndk/libcxxabi@27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/NOTICE",
            "npm/expo-sqlite@16.0.10/vendor/sqlcipher/sqlite3.c",
        ])
        version, body = texts["npm/expo-sqlite@16.0.10/vendor/sqlcipher/sqlite3.c"]
        self.assertEqual(version, "4.7.0")
        self.assertIn("\nSQLCipher\nhttp://zetetic.net\n\nCopyright (c) 2008-2024, ZETETIC LLC\n", body)
        self.assertIn("\n    * Redistributions of source code must retain", body)
        self.assertNotIn("**", body)
        self.assertNotIn("BEGIN SQLCIPHER", body)
        version, body = texts["ndk/libcxx@27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/NOTICE"]
        self.assertEqual(version, "27.1.12297006")
        self.assertIn("The libc++ library is dual licensed", body)
        self.assertNotIn("libc++abi", body)
        self.assertNotIn("compiler_rt", body)
        self.assertTrue(body.split("\n", 2)[2].startswith(il.RULE + "\n" + il.LLVM_START))
        _, body = texts["ndk/libcxxabi@27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/NOTICE"]
        self.assertIn("The libc++abi library is dual licensed", body)
        self.assertFalse(body.endswith("\n\n"))
        self.assertTrue(text.startswith("# Licence texts"))

    def test_line_numbers(self):
        t = Tree(self.root)
        t.run()
        text = t.out.read_text(encoding="utf-8")
        self.assertIn("(lines 8-20 of the file, the comment opening SQLCipher's code)", text)
        n = len(llvm_block("x").splitlines())
        self.assertIn(f"(lines {2 * n + 1}-{3 * n} of the file)", text)

    def assertFails(self, t: Tree, message: str):
        code, _, err = t.run()
        self.assertEqual(code, 1, err)
        self.assertIn(message, err)
        self.assertFalse(t.out.exists())

    def test_sqlcipher_problems(self):
        cases = {
            "no marker": (SQLITE.replace("Begin file sqlcipher.c", "Begin file other.c"), "0 'Begin file sqlcipher.c'"),
            "two markers": (SQLITE + "/************** Begin file sqlcipher.c *****/\n", "2 'Begin file sqlcipher.c'"),
            "no comment": (SQLITE.replace("sqlcipher.c ***************************************/\n/*",
                                          "sqlcipher.c ***************************************/\nint x;"),
                           "no comment right after"),
            "not closed": (SQLITE.replace("\n*/\n/* BEGIN", "\n/* BEGIN"), "not closed"),
            "no Zetetic": (SQLITE.replace("ZETETIC LLC", "Someone"), "doesn't say 'ZETETIC LLC'"),
            "no conditions": (SQLITE.replace("Redistribution and use", "Use"), "doesn't say 'Redistribution"),
            "no version": (SQLITE.replace("#define CIPHER_VERSION_NUMBER 4.7.0\n", ""), "defined as nothing"),
            "two versions": (SQLITE + "#define CIPHER_VERSION_NUMBER 4.6.1\n", "['4.6.1', '4.7.0']"),
            "bare line": (SQLITE.replace("** All rights reserved.", "All rights reserved."), "without '**'"),
        }
        for name, (sqlite, message) in cases.items():
            with self.subTest(name), tempfile.TemporaryDirectory() as d:
                self.assertFails(Tree(Path(d), sqlite=sqlite), message)

    def test_ndk_problems(self):
        cases = {
            "no match": dict(ndks={"27.0.12077973": (b"\xaa" * 20, b"\xbb" * 20)}),
            "two NDKs match": dict(ndks={"27.0.12077973": (ID_ARM, b"\xbb" * 20),
                                         "27.1.12297006": (ID_ARM, ID_X86)}),
            "ABIs from different NDKs": dict(ndks={"27.0.12077973": (ID_ARM, b"\xbb" * 20),
                                                   "27.1.12297006": (b"\xcc" * 20, ID_X86)}),
            "an ABI missing from the APK": dict(apk_ids=(ID_ARM, None)),
        }
        messages = {"no match": "arm64-v8a: 0 NDKs", "two NDKs match": "arm64-v8a: 2 NDKs",
                    "ABIs from different NDKs": "different NDKs",
                    "an ABI missing from the APK": "has no lib/x86_64/libc++_shared.so"}
        for name, kw in cases.items():
            with self.subTest(name), tempfile.TemporaryDirectory() as d:
                self.assertFails(Tree(Path(d), **kw), messages[name])

    def test_notice_problems(self):
        no_abi = NOTICE.replace("The libc++abi library is dual", "The other library is dual")
        twice = NOTICE + llvm_block("The libc++ library is dual licensed, again")
        long = NOTICE.replace(llvm_block("The libc++abi library is dual licensed under both the University of Illinois"),
                              llvm_block("The libc++abi library is dual licensed", filler=il.MAX_BLOCK))
        cases = {
            "no LLVM block": (NOTICE.replace(il.LLVM_START, "Something else:"), "no block starting"),
            "libc++abi missing": (no_abi, "0 blocks say 'The libc++abi library is dual licensed'"),
            "libc++ twice": (twice, "2 blocks say 'The libc++ library is dual licensed'"),
            "block too long": (long, "longer than 400 lines"),
        }
        for name, (notice, message) in cases.items():
            with self.subTest(name), tempfile.TemporaryDirectory() as d:
                self.assertFails(Tree(Path(d), notice=notice), message)

    def test_unreadable(self):
        t = Tree(self.root)
        t.apk.write_bytes(b"not a zip")
        code, _, err = t.run()
        self.assertEqual(code, 2, err)


if __name__ == "__main__":
    unittest.main()

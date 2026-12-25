#!/usr/bin/env python3
"""List the npm packages whose code is in the Android JS bundle, from its source map.

Standard library only, no network. Runs in CI after the release APK is built.

  python3 scripts/bundle_packages.py --map BUNDLE.map [--map ...] --lock package-lock.json --out FILE

Every `sources` entry of the source map(s) (version 3, plain or with `sections`)
that lies under a node_modules folder names one installed package: the path up to
the last `node_modules/<name>` (or `node_modules/@scope/<name>`) segment is its key
in package-lock.json, which gives its name and version. The file written has one
line per package,

  <name>@<version>

sorted, each package once however many of its modules are bundled, with " (dev)"
added when package-lock.json marks it as a dev dependency. The app's own modules
and Metro's virtual modules (no node_modules segment) are left out, and so are the
counts: they change with every code change.

This is the set of packages that ship in the app: the third-party notices list every
package `npm ci --omit=dev` installs, which also includes Expo's build tools.

Exit status: 0 written; 1 a bundled package is not in package-lock.json; 2 a map
can't be read, isn't a version 3 source map, or names no package at all.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HEADER = [
    "# npm packages whose code is in the Android JS bundle (scripts/bundle_packages.py).",
    "# From the release build's source map; one line per package, sorted.",
]


class BundleError(Exception):
    pass


class MissingPackages(Exception):
    """Bundled packages with no entry (or no version) in package-lock.json."""


def map_sources(data: object) -> list[str]:
    """The `sources` of a version 3 source map, including those of every section."""
    if not isinstance(data, dict) or data.get("version") != 3:
        raise BundleError("not a version 3 source map")
    if "sections" in data:
        sections = data["sections"]
        if not isinstance(sections, list):
            raise BundleError("`sections` is not a list")
        out: list[str] = []
        for section in sections:
            if not isinstance(section, dict) or "map" not in section:
                raise BundleError("a section has no `map` (an indexed map with `url` sections is not supported)")
            out.extend(map_sources(section["map"]))
        return out
    sources = data.get("sources")
    if not isinstance(sources, list) or not all(isinstance(s, str) for s in sources):
        raise BundleError("`sources` is missing or not a list of strings")
    root = data.get("sourceRoot") or ""
    if not isinstance(root, str):
        raise BundleError("`sourceRoot` is not a string")
    return [root.rstrip("/") + "/" + s if root else s for s in sources]


def package_key(source: str) -> str | None:
    """package-lock.json key of the installed package holding `source`, or None.

    A query or fragment (Metro's `?ctx=` for require.context, for example) is not part
    of the path: without stripping it, a source like `node_modules/pkg?ctx=1` would key
    as `node_modules/pkg?ctx=1` and stop the run as a package missing from the lockfile.
    A `node_modules` folder that does not directly follow a package (vendored files
    inside it, `node_modules/a/vendor/node_modules/b/x.js`) is that package's own files:
    npm never installs there, so the key is `node_modules/a`.
    """
    path = source.split("?", 1)[0].split("#", 1)[0]
    parts = [p for p in path.replace("\\", "/").split("/") if p]
    if "node_modules" not in parts:
        return None
    i = parts.index("node_modules")
    names: list[str] = []
    while i < len(parts) and parts[i] == "node_modules":
        rest = parts[i + 1:]
        if rest and rest[0].startswith("@"):
            if len(rest) < 2:
                break
            names.append(rest[0] + "/" + rest[1])
            i += 3
        elif rest:
            names.append(rest[0])
            i += 2
        else:
            break
    if not names:
        return None
    return "node_modules/" + "/node_modules/".join(names)


def bundle_packages(sources: list[str], lock: dict) -> list[str]:
    if lock.get("lockfileVersion") not in (2, 3):
        raise BundleError("package-lock.json must be lockfileVersion 2 or 3")
    packages = lock.get("packages", {})
    lines: set[str] = set()
    missing: set[str] = set()
    for source in sources:
        key = package_key(source)
        if key is None:
            continue
        info = packages.get(key)
        if not isinstance(info, dict) or not info.get("version"):
            missing.add(key)
            continue
        name = info.get("name") or key.rsplit("node_modules/", 1)[-1]
        lines.add(f"{name}@{info['version']}" + (" (dev)" if info.get("dev") else ""))
    if missing:
        raise MissingPackages(sorted(missing))
    return sorted(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--map", action="append", required=True, type=Path, help="source map (repeatable)")
    ap.add_argument("--lock", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args(argv)
    try:
        sources: list[str] = []
        for path in args.map:
            try:
                sources.extend(map_sources(json.loads(path.read_text(encoding="utf-8"))))
            except (OSError, ValueError) as exc:
                raise BundleError(f"{path}: {exc}") from exc
            except BundleError as exc:
                raise BundleError(f"{path}: {exc}") from exc
        lock = json.loads(args.lock.read_text(encoding="utf-8"))
        lines = bundle_packages(sources, lock)
    except MissingPackages as exc:
        for key in exc.args[0]:
            print(f"error: bundled package {key} is not in package-lock.json", file=sys.stderr)
        return 1
    except (BundleError, OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if not lines:
        print("error: the source map names no package under node_modules", file=sys.stderr)
        return 2
    args.out.write_text("\n".join(HEADER + lines) + "\n", encoding="utf-8")
    print(f"{len(lines)} packages in the bundle written to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

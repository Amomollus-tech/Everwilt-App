#!/usr/bin/env bash
# Fail unless the npm packages in the release JS bundle are exactly docs/notices/js-bundle-packages.txt.
#
#   bash scripts/check_js_bundle.sh COMPOSED_MAP PACKAGER_MAP PACKAGE_LOCK COMMITTED_LIST
#
# Runs in CI (android-apk) after the release build. Both source maps must exist and be
# non-empty (the release build writes both while React Native's default hermesFlags
# "-O -output-source-map" apply), scripts/bundle_packages.py must read each of them,
# and they must name the same packages. The list is written to js-bundle-packages.txt
# in the current folder. When it differs from COMMITTED_LIST (or that file is missing),
# the list is printed gzip + base64 with its SHA-256 for the lead to commit, and the
# check fails: a package that ships without a notices row, or a row for a package that
# no longer ships, both stop the build.
#
# Exit status: 0 matches; 1 anything else (each case prints an ::error:: line).
set -euo pipefail

if test "$#" -ne 4; then
  echo "usage: check_js_bundle.sh COMPOSED_MAP PACKAGER_MAP PACKAGE_LOCK COMMITTED_LIST" >&2
  exit 1
fi
composed=$1 packager=$2 lock=$3 committed=$4
here=$(cd "$(dirname "$0")" && pwd)
out=js-bundle-packages.txt
rm -f "$out" composed.packages packager.packages

for f in "$composed" "$packager"; do
  if ! test -s "$f"; then
    echo "::error::no source map at $f: the release build's maps moved or hermesFlags changed"
    exit 1
  fi
done

status=0
python3 "$here/bundle_packages.py" --map "$composed" --lock "$lock" --out composed.packages || status=$?
if test "$status" -ne 0; then
  echo "::error::bundle_packages.py failed on $composed (exit $status)"
  exit 1
fi
python3 "$here/bundle_packages.py" --map "$packager" --lock "$lock" --out packager.packages || status=$?
if test "$status" -ne 0; then
  echo "::error::bundle_packages.py failed on $packager (exit $status)"
  exit 1
fi

if ! cmp -s composed.packages packager.packages; then
  diff packager.packages composed.packages || true
  echo "::error::the composed and packager maps name different packages"
  exit 1
fi
echo "the composed and packager maps name the same packages"

cp composed.packages "$out"
cat "$out"
if test -f "$committed" && cmp -s "$out" "$committed"; then
  echo "$committed matches the build"
  exit 0
fi
echo "JS_BUNDLE_PACKAGES_SHA256 $(sha256sum "$out" | cut -d' ' -f1)"
echo "JS_BUNDLE_PACKAGES_B64_BEGIN"; gzip -9n -c "$out" | base64 -w 0; echo; echo "JS_BUNDLE_PACKAGES_B64_END"
echo "::error::$committed is missing or stale: commit the list printed above, then run python3 scripts/generate_notices.py."
exit 1

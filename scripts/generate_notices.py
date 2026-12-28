#!/usr/bin/env python3
"""Regenerate THIRD_PARTY_NOTICES.md: the third-party software inventory.

Standard library only, no network.

  python3 scripts/generate_notices.py           write THIRD_PARTY_NOTICES.md
  python3 scripts/generate_notices.py --check   exit 1 if the committed file is stale
  python3 scripts/generate_notices.py --texts OUT
        (needs node_modules, so CI only) also write OUT with every inventoried
        package's own licence files (LICENSE, LICENCE, COPYING, NOTICE), and
        list the packages where none was found.

Sources:
  * package-lock.json: every package `npm ci --omit=dev` installs, with the
    version and the licence the package declares. This is a superset of what
    ships in the app: it includes Expo's build tools.
  * modules/*/android/build.gradle: the direct Maven dependencies of our own
    native modules (implementation/api lines; test-only lines are skipped).
    An artifact missing from NATIVE_LICENSES is an error, so a new native
    dependency can't be added without recording its licence.
  * app.json: SQLCipher, when the expo-sqlite plugin has useSQLCipher.
  * docs/notices/android-runtime-classpath.txt: the Gradle releaseRuntimeClasspath
    tree of the Android app (androidx, React Native, Hermes, Kotlin and the rest
    that Expo and React Native pull in), copied from CI. Each library's licence
    comes from MAVEN_GROUP_LICENSES; a group missing there is an error.
  * docs/notices/android-licence-files.txt: the licence files inside those
    libraries, copied from CI. Each EMBEDDED_COMPONENTS row (a component bundled
    inside a library under its own licence, such as OkHttp's Public Suffix List)
    is checked against it. Every library of the tree must be in it, and each one
    without a licence file of its own (its lists at the top, or only an
    EMBEDDED_COMPONENTS entry) must be tied by ANDROID_LIBRARY_TEXTS to a committed
    text or be listed in ANDROID_TEXTS_PENDING.

  * docs/notices/android-native-libs.txt: the native libraries (.so) of the release
    APK and the libraries each one needs, copied from CI. Each SO_COMPONENTS row (a
    shipped .so that no other table lists, such as OpenSSL's libcrypto) is listed
    while its .so is in that file, and checked against it.
  * docs/notices/android-so-origins.txt: where each of those .so files comes from (an
    AAR of the Gradle tree, a Gradle project's CMake output, the NDK), copied from CI.
    Every shipped .so must be accounted for: by an SO_COMPONENTS row, by an Android
    library of the tree, or by the JS package whose native build produced it
    (BUILT_SO, BUILT_PROJECTS). An unaccounted .so is an error.

  * docs/notices/android-so-markers.txt: hints of statically linked code in each of
    those .so files (scripts/so_markers.py), and docs/notices/static-licence-texts.txt:
    the licence files of that code at the tags matching the build's versions
    (scripts/static_licences.py), both copied from CI. Each STATIC_COMPONENTS row (code
    linked into a shipped .so under its own licence) is checked against both.
  * docs/notices/installed-licence-texts.txt: the licence texts of SQLCipher (from the source
    expo-sqlite vendors) and of LLVM libc++ and libc++abi (from the toolchain NOTICE of the NDK
    whose libc++_shared.so the APK ships), copied by scripts/installed_licences.py from the files
    the build used, copied from CI. SQLCIPHER and the libc++ SO_COMPONENTS row are checked
    against it; CI fails the APK job when the build's file differs.

  * docs/notices/js-bundle-packages.txt: the npm packages whose code is in the release JS
    bundle, from its source map (scripts/bundle_packages.py), copied from CI. Each must be
    one of the inventoried packages at the same version; it is marked in the JS table.
    CI fails the APK job when the build's list differs (scripts/check_js_bundle.sh).

  python3 scripts/generate_notices.py --android-tree FILE
        (CI, after the Gradle dependencies task) exit 1 if FILE resolves to
        different Android libraries than the committed tree.

The app's own code and art are not third-party and are not licensed here.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_NAME = "THIRD_PARTY_NOTICES.md"

# group:artifact prefix -> (component, licence). Prefix match on "group:artifact".
NATIVE_LICENSES = {
    "androidx.media3:": ("AndroidX Media3", "Apache-2.0"),
    "org.bouncycastle:": ("Bouncy Castle", "Bouncy Castle Licence (MIT-style)"),
}
# group:artifact of a native dependency -> its licence file in STATIC_TEXTS (fetched by
# scripts/static_licences.py at the release tag, G68) and a phrase the text must contain. It is an
# error if the file has no fetched text under `text`, the text is for another version than the
# module declares, or it lacks `text_marker`.
NATIVE_TEXTS = {
    "org.bouncycastle:bcprov-jdk15to18": {"text": "bcgit/bc-java@r1rv79/LICENSE.md",
                                          "text_marker": "The Legion of the Bouncy Castle Inc."},
    "androidx.media3:media3-exoplayer": {"text": "androidx/media@1.4.1/LICENSE",
                                         "text_marker": "Version 2.0, January 2004"},
}

# Components bundled inside an Android library under a licence of their own, which the
# by-Maven-group table can't show. Recorded by hand from a licence file CI collected
# (ANDROID_TEXTS): a row is listed while its library is in the Gradle tree, and it is an
# error if that file has no entry for the library's resolved version with the recorded
# path, or the entry's text no longer contains `marker`.
EMBEDDED_COMPONENTS = [
    {"library": "com.squareup.okhttp3:okhttp",
     "entry": "okhttp3/internal/publicsuffix/NOTICE",
     "marker": "Mozilla Public License, v. 2.0",
     "component": "The Public Suffix List (OkHttp's `publicsuffixes.gz`)",
     "license": "MPL-2.0 (as OkHttp's `publicsuffix/NOTICE` states)",
     "used_by": "OkHttp"},
]

# Licence texts for the Android libraries with no licence file of their own (listed at the top
# of ANDROID_TEXTS as without an archive or without a licence file, or holding only an
# EMBEDDED_COMPONENTS entry). Each rule ties libraries to a text already committed, by the
# licence MAVEN_GROUP_LICENSES gives their group (`license`) or by a "group:artifact" prefix
# (`prefix`); the first matching rule wins, prefixes before licences. `file` is "static"
# (STATIC_TEXTS, keyed "<repo>@<tag>/<path>") or "npm" (NPM_TEXTS, keyed by the entry's heading
# after "===== "). The text must be there, fetched, containing every `markers` phrase, and with
# `same_version` at the library's own version. `also` lists further files of the same file kind
# that go with the text (each {"text", "markers"}), checked the same way.
ANDROID_LIBRARY_TEXTS = [
    {"prefix": "org.bouncycastle:", "file": "static", "text": "bcgit/bc-java@r1rv79/LICENSE.md",
     "same_version": True, "markers": ["Copyright (c) 2000-2024 The Legion of the Bouncy Castle Inc."],
     "name": "Bouncy Castle's `LICENSE.md`"},
    {"prefix": "com.facebook.fresco:", "file": "static", "text": "facebook/fresco@v3.6.0/LICENSE",
     "same_version": True, "markers": ["MIT License", "Copyright (c) Meta Platforms, Inc. and affiliates."],
     "name": "Fresco's `LICENSE`"},
    {"prefix": "com.facebook.react:react-android:", "file": "npm", "text": "react-native 0.81.5 (MIT): LICENSE",
     "same_version": True, "markers": ["MIT License", "Copyright (c) Meta Platforms, Inc. and affiliates."],
     "name": "React Native's `LICENSE`"},
    # hermes-android is built from the Hermes commit React Native 0.81.5 names in sdks/.hermesversion;
    # the text key holds the library's version (static_licences.py checks the commit against it).
    {"prefix": "com.facebook.react:hermes-android:", "file": "static",
     "text": "facebook/hermes@e0fc67142ec0763c6b6153ca2bf96df815539782/LICENSE",
     "same_version": True, "markers": ["MIT License", "Copyright (c) Meta Platforms, Inc. and affiliates."],
     "name": "Hermes's `LICENSE`"},
    # The Expo modules' LICENSE at the expo/expo commit each npm package names (gitHead); modules
    # built from one commit share the entry, which then lists each module's version.
    *[{"prefix": f"{maven}:", "file": "static",
       "text": f"expo/expo@{head}/LICENSE", "same_version": True,
       "markers": ["The MIT License (MIT)", "Copyright (c) 2015-present 650 Industries, Inc. (aka Expo)"],
       "name": f"Expo's `LICENSE` at expo-{package}'s commit"}
      for maven, package, head in [
          ("expo.modules.asset:expo.modules.asset", "asset", "12d6ea8d413e5bc80e8808cca52f47b146d44a90"),
          ("host.exp.exponent:expo.modules.crypto", "crypto", "dd4e87727c4ef32ac5d8a7b5a42fd80da254140f"),
          ("host.exp.exponent:expo.modules.documentpicker", "document-picker", "172a69f5f70c1d0e043e1532f924de97210cabc3"),
          ("host.exp.exponent:expo.modules.filesystem", "file-system", "5b42e3d21e0ac5e086752361ca8a5cb4de53bec1"),
          ("host.exp.exponent:expo.modules.font", "font", "45c60e10956764bbac6c62454890eeb25c74bbd6"),
          ("host.exp.exponent:expo.modules.keepawake", "keep-awake", "172a69f5f70c1d0e043e1532f924de97210cabc3"),
          ("host.exp.exponent:expo.modules.screencapture", "screen-capture", "5b42e3d21e0ac5e086752361ca8a5cb4de53bec1"),
          ("host.exp.exponent:expo.modules.securestore", "secure-store", "172a69f5f70c1d0e043e1532f924de97210cabc3"),
      ]],
    # Yoga, Infer and Bolts-Android: the licence files at the tags G80 named (static_licences.py
    # SOURCES), first fetched by CI run 51991861001. Bolts-Android's PATENTS grant goes with its LICENSE.
    {"prefix": "com.facebook.yoga:proguard-annotations:", "file": "static", "text": "facebook/yoga@v1.19.0/LICENSE",
     "same_version": True, "markers": ["MIT License", "Copyright (c) Facebook, Inc. and its affiliates."],
     "name": "Yoga's `LICENSE`"},
    {"prefix": "com.facebook.infer.annotation:infer-annotation:", "file": "static",
     "text": "facebook/infer@infer-annotation-0.18.0/LICENSE", "same_version": True,
     "markers": ["MIT License", "Copyright (c) Facebook, Inc. and its affiliates."], "name": "Infer's `LICENSE`"},
    {"prefix": "com.parse.bolts:bolts-tasks:", "file": "static", "text": "BoltsFramework/Bolts-Android@1.4.0/LICENSE",
     "same_version": True,
     "markers": ["BSD License", "Copyright (c) 2013-present, Facebook, Inc. All rights reserved.",
                 "Neither the name Facebook nor the names of its contributors"],
     "also": [{"text": "BoltsFramework/Bolts-Android@1.4.0/PATENTS",
               "markers": ["Additional Grant of Patent Rights Version 2", "the Bolts software distributed by Facebook"]}],
     "name": "Bolts-Android's `LICENSE` and `PATENTS`"},
    # The whole Apache License 2.0, as AndroidX Media3 ships it; the licence text is the same for
    # every project under it. Whether a project also has a NOTICE file to pass on is not checked here.
    {"license": "Apache-2.0", "file": "static", "text": "androidx/media@1.4.1/LICENSE", "same_version": False,
     "markers": ["Version 2.0, January 2004", "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION",
                 "END OF TERMS AND CONDITIONS"],
     "name": "the Apache License 2.0"},
]
# "group:artifact:" (or "group:") prefixes of libraries without a licence file whose text is not
# committed yet. A library no rule covers and not listed here is an error, as is a library listed
# here that a rule covers. (A test checks that each prefix still matches a library of the
# committed tree.)
ANDROID_TEXTS_PENDING: list[str] = []

# The source repositories of Apache-2.0 libraries without a licence file of their own whose files at
# the root, at the tag (or AOSP commit) of the build's version, CI's informational notices step logs.
# The lead read those logs: none has a file named NOTICE at the root (docs/DECISIONS.md: D-R58, fbjni
# in D-G85-G87, Media3 in D-G90-G91, AppCompat in D-G92-G94, Activity, core and the older Kotlin tags in
# D-G95-G96, eight more AndroidX folders and failureaccess in D-R66, Biometric, ResourceInspection and
# SwipeRefreshLayout in D-G107-G108, Concurrent, VectorDrawable and VersionedParcelable in D-G109-G110,
# thirteen 1.0.0 libraries in D-G117-G118).
# A library is counted as checked
# only when its coordinate starts with `prefix` (or one of them, when it is a tuple) and its version
# is `version`; every other Apache-2.0 library without a licence file is named as not checked. (A test checks that each entry's `probe`, or its `source`
# when it has none, is still in the CI step, and that each entry matches a library.)
APACHE_NOTICE_SOURCES = [
    {"project": "Media3", "source": "androidx/media@1.4.1", "prefix": "androidx.media3:", "version": "1.4.1"},
    # AOSP's frameworks/support at the end of AppCompat 1.7.0's release log: libraryversions.toml
    # there has APPCOMPAT = "1.7.0", an atomic group, and appcompat/ holds both modules (run 52042971835).
    {"project": "AppCompat", "source": "platform/frameworks/support@31e0791ed498d528e1ee51f54e0c7cd334729997",
     "probe": "appcompat@31e0791ed498d528e1ee51f54e0c7cd334729997", "prefix": "androidx.appcompat:",
     "version": "1.7.0"},
    # The end of Activity 1.7.0's release log: ACTIVITY = "1.7.0", an atomic group; activity/ has no
    # NOTICE (run 52052035274).
    {"project": "Activity", "source": "platform/frameworks/support@83d3b196775ea26547854fb88000b4ef5c2649fd",
     "probe": "activity@83d3b196775ea26547854fb88000b4ef5c2649fd", "prefix": "androidx.activity:activity:",
     "version": "1.7.0"},
    # The end of Core 1.13.1's release log: CORE = "1.13.1" (not an atomic group), and both modules'
    # build.gradle set mavenVersion = LibraryVersions.CORE; core/ has no NOTICE (run 52052035274).
    {"project": "Core", "source": "platform/frameworks/support@3be294a272164cf1920219d3e09cbabfefeb1de6",
     "probe": "core@3be294a272164cf1920219d3e09cbabfefeb1de6",
     "prefix": ("androidx.core:core:", "androidx.core:core-ktx:"), "version": "1.13.1"},
    # The ends of the release logs G96 quoted, read from Gitiles by run 52061688716. None of the root
    # files, nor anything in the library's folder (recursive), is named NOTICE at these commits.
    # Annotation is not an atomic group: ANNOTATION = "1.8.1" at the first commit and
    # ANNOTATION_EXPERIMENTAL = "1.4.0" at the second, each module's build.gradle setting
    # mavenVersion = LibraryVersions.<its key>. annotation/annotation/build.gradle also declares
    # androidXMultiplatform { jvm() } (lines 18 and 20, run 52070444957), the target annotation-jvm
    # is published from.
    {"project": "Annotation", "source": "platform/frameworks/support@1c31837541924de174f7b1b14106bc9bc29a0080",
     "probe": "annotation@1c31837541924de174f7b1b14106bc9bc29a0080",
     "prefix": ("androidx.annotation:annotation:", "androidx.annotation:annotation-jvm:"), "version": "1.8.1"},
    {"project": "Annotation", "source": "platform/frameworks/support@d25969e764bee00b0d8bb519bdd1487ef71e94de",
     "probe": "annotation@d25969e764bee00b0d8bb519bdd1487ef71e94de",
     "prefix": ("androidx.annotation:annotation-experimental:",), "version": "1.4.0"},
    # Atomic groups at the version the build uses (libraryversions.toml's atomicGroupVersion).
    {"project": "Arch Core", "source": "platform/frameworks/support@d00300b06c00dbf348f871980400948cdf7b10dc",
     "probe": "arch/core@d00300b06c00dbf348f871980400948cdf7b10dc", "prefix": "androidx.arch.core:",
     "version": "2.2.0"},
    {"project": "Emoji2", "source": "platform/frameworks/support@a31add952e44ab4aa0fac28de27e3d2f8a7a726b",
     "probe": "emoji2@a31add952e44ab4aa0fac28de27e3d2f8a7a726b", "prefix": "androidx.emoji2:", "version": "1.3.0"},
    {"project": "Fragment", "source": "platform/frameworks/support@16c70a04b803a84c147e758bfce0e6d2051f2fa2",
     "probe": "fragment@16c70a04b803a84c147e758bfce0e6d2051f2fa2", "prefix": "androidx.fragment:",
     "version": "1.5.4"},
    {"project": "ProfileInstaller", "source": "platform/frameworks/support@3305e24b86112613150e9999ff18ea462a5ab76b",
     "probe": "profileinstaller@3305e24b86112613150e9999ff18ea462a5ab76b", "prefix": "androidx.profileinstaller:",
     "version": "1.3.1"},
    {"project": "SavedState", "source": "platform/frameworks/support@800c80137427602e8e003b8aad0e3051436bdd17",
     "probe": "savedstate@800c80137427602e8e003b8aad0e3051436bdd17", "prefix": "androidx.savedstate:",
     "version": "1.2.1"},
    {"project": "Tracing", "source": "platform/frameworks/support@538750227118fd2cca14f4de7df81bace1f50dd3",
     "probe": "tracing@538750227118fd2cca14f4de7df81bace1f50dd3", "prefix": "androidx.tracing:", "version": "1.2.0"},
    # Lifecycle: LIFECYCLE = "2.6.2", an atomic group (run 52070444957). lifecycle/ holds one NOTICE,
    # lifecycle-compiler/src/main/resources/NOTICE.txt, which lists javapoet bundled in
    # lifecycle-compiler, a module the build doesn't use; so the entry names the 7 modules it does use.
    {"project": "Lifecycle", "source": "platform/frameworks/support@7be61b15f970440682c946bd769cc7e3737acd86",
     "probe": "lifecycle@7be61b15f970440682c946bd769cc7e3737acd86",
     "prefix": tuple(f"androidx.lifecycle:lifecycle-{m}:" for m in (
         "common", "livedata", "livedata-core", "process", "runtime", "viewmodel", "viewmodel-savedstate")),
     "version": "2.6.2"},
    # Commits from before libraryversions.toml: buildSrc's LibraryVersions.kt gives the version and
    # LibraryGroups.kt a LibraryGroup with that version, and the module's build.gradle sets
    # mavenGroup = LibraryGroups.<key> with no mavenVersion of its own (run 52070444957). Each entry
    # names the one module the build uses.
    {"project": "Collection", "source": "platform/frameworks/support@271a55ffaa9a85ba4f84c140c435906d088e79a0",
     "probe": "collection@271a55ffaa9a85ba4f84c140c435906d088e79a0", "prefix": ("androidx.collection:collection:",),
     "version": "1.2.0"},
    {"project": "ExifInterface", "source": "platform/frameworks/support@00bc5313008ea35c4c78635d300238697527b76b",
     "probe": "exifinterface@00bc5313008ea35c4c78635d300238697527b76b",
     "prefix": ("androidx.exifinterface:exifinterface:",), "version": "1.3.6"},
    {"project": "Startup", "source": "platform/frameworks/support@8337e0c05174a73ea6db825b680f461c33144bf4",
     "probe": "startup@8337e0c05174a73ea6db825b680f461c33144bf4", "prefix": ("androidx.startup:startup-runtime:",),
     "version": "1.1.1"},
    # Autofill: the same buildSrc layout (AUTOFILL = Version("1.1.0"), LibraryGroup("androidx.autofill",
    # LibraryVersions.AUTOFILL), autofill/autofill/build.gradle sets mavenGroup = LibraryGroups.AUTOFILL),
    # no NOTICE at the root or in autofill/ (run 52132353030).
    {"project": "Autofill", "source": "platform/frameworks/support@7ef7019a95c1b606a0ccd2856b1ad7b332e3501b",
     "probe": "autofill@7ef7019a95c1b606a0ccd2856b1ad7b332e3501b", "prefix": ("androidx.autofill:autofill:",),
     "version": "1.1.0"},
    # The same layout at the release commits G102 and G105 gave, read by run 52154245543: no NOTICE at
    # the root or in the folder (biometric/ 170 entries, resourceinspection/ 20, swiperefreshlayout/
    # 76); LibraryVersions.kt has the version, LibraryGroups.kt a LibraryGroup with it, and the
    # module's build.gradle sets mavenGroup = LibraryGroups.<key> with no mavenVersion.
    {"project": "Biometric", "source": "platform/frameworks/support@c70e4a93bc85cc874a265a67336315991aff82e5",
     "probe": "biometric@c70e4a93bc85cc874a265a67336315991aff82e5", "prefix": ("androidx.biometric:biometric:",),
     "version": "1.1.0"},
    {"project": "ResourceInspection",
     "source": "platform/frameworks/support@8ae940536431022e180d2b13f8981184dc60fa74",
     "probe": "resourceinspection@8ae940536431022e180d2b13f8981184dc60fa74",
     "prefix": ("androidx.resourceinspection:resourceinspection-annotation:",), "version": "1.0.1"},
    {"project": "SwipeRefreshLayout",
     "source": "platform/frameworks/support@6b97b146b743340c9d9b6fa54e735404374f2a5f",
     "probe": "swiperefreshlayout@6b97b146b743340c9d9b6fa54e735404374f2a5f",
     "prefix": ("androidx.swiperefreshlayout:swiperefreshlayout:",), "version": "1.1.0"},
    # Module folders not named after the artifact, read by run 52165503339: settings.gradle names the
    # Gradle project for each (includeProject(":concurrent:concurrent-futures", "concurrent/futures"),
    # (":vectordrawable", "graphics/drawable/static"), (":vectordrawable-animated",
    # "graphics/drawable/animated"), (":versionedparcelable", "versionedparcelable")), and the artifact
    # takes the project's name. No NOTICE at the root or in the folder (concurrent/ 70 entries,
    # graphics/ 268, versionedparcelable/ 50). Concurrent: FUTURES = Version("1.1.0") in a LibraryGroup,
    # the module with no mavenVersion. VectorDrawable and VersionedParcelable: groups without a version
    # (LibraryGroup(…, false)); each module sets mavenVersion = LibraryVersions.<key>, and
    # VECTORDRAWABLE, VECTORDRAWABLE_ANIMATED = Version("1.1.0"), VERSIONED_PARCELABLE = Version("1.1.1").
    {"project": "Concurrent", "source": "platform/frameworks/support@a14b33c6c6a435ff5409f18396180e9b61b1425a",
     "probe": "concurrent@a14b33c6c6a435ff5409f18396180e9b61b1425a",
     "prefix": ("androidx.concurrent:concurrent-futures:",), "version": "1.1.0"},
    {"project": "VectorDrawable", "source": "platform/frameworks/support@7e8073001f8db1bc9e0ff39615c67f390a6a6420",
     "probe": "graphics@7e8073001f8db1bc9e0ff39615c67f390a6a6420",
     "prefix": ("androidx.vectordrawable:vectordrawable:", "androidx.vectordrawable:vectordrawable-animated:"),
     "version": "1.1.0"},
    {"project": "VersionedParcelable",
     "source": "platform/frameworks/support@9fd278801e06c07a5d230fd7edbb97e16c322949",
     "probe": "versionedparcelable@9fd278801e06c07a5d230fd7edbb97e16c322949",
     "prefix": ("androidx.versionedparcelable:versionedparcelable:",), "version": "1.1.1"},
    # Fourteen of the fifteen 1.0.0 libraries, at the master commit on the androidx/androidx mirror
    # that set the release versions (run 52208120211): LibraryVersions.kt line 26
    # SUPPORT_LIBRARY = Version("1.0.0") (1.0.0-rc01 at its parent ffa834054dfa…), each project's
    # build.gradle sets mavenVersion = LibraryVersions.SUPPORT_LIBRARY (settings.gradle names the
    # folders; the legacy ones are under legacy/), and no NOTICE at the root or in the folders, none
    # truncated. The one NOTICE-named file, legacy/core-ui/NOTICES.md, is a change log of the 23.0.1
    # support library (run 52218791936), not a notice to pass on. It is not the release build commit,
    # so the notices say what it is (`note`). coordinatorlayout is not counted: its build.gradle
    # switched from SUPPORT_LIBRARY (1.0.0-rc01) to its own COORDINATORLAYOUT 1.1.0-alpha01 at
    # 0d2ca8e388ed… (Aug 30 2018), and none of the mirror's commits up to 50a39caa gives it 1.0.0.
    {"project": "AndroidX 1.0.0", "source": "androidx/androidx@50a39caa72955aae0c75225fd9805ab537cbf049",
     "note": "the commit that set the 1.0.0 versions, not the release build commit",
     "probe": "50a39caa72955aae0c75225fd9805ab537cbf049",
     "prefix": tuple(f"androidx.{g}:{a}:" for g, a in (
         ("asynclayoutinflater", "asynclayoutinflater"), ("cursoradapter", "cursoradapter"),
         ("customview", "customview"), ("drawerlayout", "drawerlayout"), ("interpolator", "interpolator"),
         ("legacy", "legacy-support-core-ui"), ("legacy", "legacy-support-core-utils"),
        ("legacy", "legacy-support-v4"), ("loader", "loader"),
         ("localbroadcastmanager", "localbroadcastmanager"), ("media", "media"), ("print", "print"),
         ("slidingpanelayout", "slidingpanelayout"), ("viewpager", "viewpager"))),
     "version": "1.0.0"},
    {"project": "fbjni", "source": "facebookincubator/fbjni@v0.7.0", "prefix": "com.facebook.fbjni:",
     "version": "0.7.0"},
    {"project": "SoLoader", "source": "facebook/SoLoader@v0.12.1", "prefix": "com.facebook.soloader:",
     "version": "0.12.1"},
    {"project": "Guava", "source": "google/guava@v33.0.0", "prefix": "com.google.guava:guava:",
     "version": "33.0.0-android"},
    # failureaccess's own release tag; its POM at v33.0.0 has <version>1.0.2</version> (run 52052035274).
    {"project": "Guava failureaccess", "source": "google/guava@failureaccess-v1.0.2",
     "prefix": "com.google.guava:failureaccess:", "version": "1.0.2"},
    {"project": "OkHttp", "source": "square/okhttp@parent-4.9.2", "prefix": "com.squareup.okhttp3:",
     "version": "4.9.2"},
    {"project": "Okio", "source": "square/okio@parent-2.9.0", "prefix": "com.squareup.okio:", "version": "2.9.0"},
    {"project": "Kotlin", "source": "JetBrains/kotlin@v2.1.20", "prefix": "org.jetbrains.kotlin:",
     "version": "2.1.20"},
    {"project": "Kotlin", "source": "JetBrains/kotlin@v1.8.20", "prefix": "org.jetbrains.kotlin:kotlin-stdlib-jdk8:",
     "version": "1.8.20"},
    {"project": "Kotlin", "source": "JetBrains/kotlin@v1.3.72",
     "prefix": "org.jetbrains.kotlin:kotlin-annotations-jvm:", "version": "1.3.72"},
    {"project": "kotlinx.coroutines", "source": "Kotlin/kotlinx.coroutines@1.7.3", "prefix": "org.jetbrains.kotlinx:",
     "version": "1.7.3"},
    {"project": "JetBrains annotations", "source": "JetBrains/java-annotations@23.0.0",
     "prefix": "org.jetbrains:annotations:", "version": "23.0.0"},
    {"project": "JSpecify", "source": "jspecify/jspecify@v1.0.0", "prefix": "org.jspecify:", "version": "1.0.0"},
]

# Native libraries in the APK that come from a component no other table lists. Recorded by hand
# from the APK's native libraries (ANDROID_SO, copied from CI): a row is listed while its `so` is
# in that file, and it is an error if `needed_by` no longer needs it there, or (`origin`) if
# ANDROID_ORIGINS has no origin for it that starts with that text. When the installed
# package is present (CI), `source` must still contain `line`, so a version change can't keep a
# stale row. A row with `version` must have it in `line`, and its licence file in STATIC_TEXTS
# (`text`, at that version, containing `text_marker`), as for STATIC_COMPONENTS.
SO_COMPONENTS = [
    {"so": "libcrypto.so",
     "needed_by": "libexpo-sqlite.so",
     "origin": "built node_modules/expo-sqlite/android",
     "source": "node_modules/expo-sqlite/android/build.gradle",
     "line": "compileOnly 'io.github.ronickg:openssl:3.3.2-1'",
     "version": "3.3.2",
     # The binary says "OpenSSL 3.3.2 3 Sep 2024" (CI run 51697134829); LICENSE.txt at the
     # openssl-3.3.2 tag, fetched by CI run 51870123022.
     "text": "openssl/openssl@openssl-3.3.2/LICENSE.txt", "text_marker": "Version 2.0, January 2004",
     "name": "OpenSSL",
     "component": "OpenSSL `libcrypto` 3.3.2 (prebuilt, `io.github.ronickg:openssl:3.3.2-1`)",
     "license": "Apache-2.0 (OpenSSL 3.x)",
     "used_by": "expo-sqlite (SQLCipher's crypto)"},
    # The C++ standard library. AARs of React Native and fbjni carry copies too, but it is LLVM's
    # code under LLVM's licence whichever copy is packaged; the NDK's
    # toolchains/llvm/prebuilt/linux-x86_64/NOTICE says "The LLVM Project is under the Apache
    # License v2.0 with LLVM Exceptions" in both NDKs the builds used (CI run 51709287744).
    # The APK's copy has the build ID of NDK 27.1.12297006's sysroot copy only (CI run
    # 51891803869), and exports 46 libc++abi symbols (`__cxa_*`, `__gxx_personality*`) and no
    # unwinder ones on both ABIs (run 51901808488), so libc++abi's block is included with libc++'s.
    # `installed_version` must appear in `line`; each `installed` text must be in INSTALLED_TEXTS
    # at that version and contain its phrase.
    {"so": "libc++_shared.so",
     "needed_by": "libreactnative.so",
     "origin": "ndk 27.",
     "source": "node_modules/react-native/gradle/libs.versions.toml",
     "line": 'ndkVersion = "27.1.12297006"',
     "installed_version": "27.1.12297006",
     "installed": [
         {"text": "ndk/libcxx@27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/NOTICE",
          "text_marker": "The libc++ library is dual licensed"},
         {"text": "ndk/libcxxabi@27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/NOTICE",
          "text_marker": "The libc++abi library is dual licensed"},
     ],
     "name": "LLVM libc++ with libc++abi",
     "component": "LLVM libc++ and libc++abi (`libc++_shared.so`, Android NDK 27.1.12297006)",
     "license": "Apache-2.0 WITH LLVM-exception (the NDK's LLVM NOTICE)",
     "used_by": "React Native, Expo modules, fbjni (C++ standard library)"},
]

# SQLCipher, built by expo-sqlite from the source it vendors when app.json sets useSQLCipher.
# CIPHER_VERSION_NUMBER 4.7.0 in vendor/sqlcipher/sqlite3.c of expo-sqlite 16.0.10 (CI run
# 51882594888). It is an error if package-lock.json has another expo-sqlite version, if the
# installed sqlite3.c (CI) doesn't define `version`, or if INSTALLED_TEXTS has no text under
# `text` at `version` containing `text_marker`.
SQLCIPHER = {
    "expo_sqlite": "16.0.10",
    "version": "4.7.0",
    "source": "node_modules/expo-sqlite/vendor/sqlcipher/sqlite3.c",
    "text": "npm/expo-sqlite@16.0.10/vendor/sqlcipher/sqlite3.c",
    "text_marker": "Copyright (c) 2008-2024, ZETETIC LLC",
}

# Native libraries built in the app's own Gradle project (android/app) from a JS package's
# sources, recorded by hand from the CMake files CI printed (run 51709287744): React Native's
# ReactNative-application.cmake defines the app library, and the generated autolinking file adds
# react-native-safe-area-context's jni folder, whose target is the codegen library.
BUILT_SO = {
    "libappmodules.so": {"project": "android/app", "package": "react-native"},
    "libreact_codegen_safeareacontext.so": {"project": "android/app",
                                            "package": "react-native-safe-area-context"},
}
# A Gradle project of an npm package: the .so files only found in its CMake output are its own.
BUILT_PROJECTS = {
    "node_modules/expo-modules-core/android": "expo-modules-core",
    "node_modules/expo-sqlite/android": "expo-sqlite",
}

# Third-party code linked statically into a shipped .so under its own licence. Recorded by hand
# from build evidence printed by CI run 51719702124: Fresco v3.6.0's
# native-imagetranscoder/src/main/jni/native-imagetranscoder/Android.mk links the static
# `fb_jpegturbo` built from third-party/libjpeg-turbo-2.1.5.1; React Native's installed
# ReactAndroid/src/main/jni/third-party/folly/CMakeLists.txt has
# `target_link_libraries(folly_runtime glog double-conversion boost fmt fast_float)`.
# A row is listed while each of its `so` is in the APK. It is an error if:
#   * `marker` (when set) is missing from ANDROID_MARKERS for one of them, on any ABI it ships for
#     (fmt and boost leave no marker: their evidence is the CMake line alone);
#   * STATIC_TEXTS has no fetched text under `text`, or the text lacks `text_marker`;
#   * `pinned_by` (a library whose build vendors this version) is not resolved at that version
#     in the committed Gradle tree;
#   * the installed package is present (CI) and `source` no longer contains `line`, or
#     `toml` no longer gives `version` in React Native's libs.versions.toml.
RN_THIRD_PARTY = {"source": "node_modules/react-native/ReactAndroid/src/main/jni/third-party/folly/CMakeLists.txt",
                  "line": "target_link_libraries(folly_runtime glog double-conversion boost fmt fast_float)"}
RN_STATIC_SO = ["libjsi.so", "libreactnative.so"]
STATIC_COMPONENTS = [
    {"component": "libjpeg-turbo", "version": "2.1.5.1", "so": ["libnative-imagetranscoder.so"],
     "marker": "libjpeg-turbo 2.1.5.1",
     "text": "libjpeg-turbo/libjpeg-turbo@2.1.5.1/LICENSE.md",
     "text_marker": "three compatible BSD-style open source licenses",
     "license": "IJG, BSD-3-Clause and Zlib (libjpeg-turbo's LICENSE.md)",
     "pinned_by": "com.facebook.fresco:fresco:3.6.0",
     "used_by": "Fresco's JPEG transcoder (static `fb_jpegturbo`)"},
    # static-webp's Android.mk imports third-party/libwebp-1.3.2 (CI run 51719702124).
    {"component": "libwebp", "version": "1.3.2", "so": ["libstatic-webp.so"], "marker": "libwebp API",
     "text": "webmproject/libwebp@v1.3.2/COPYING",
     "text_marker": "Redistribution and use in source and binary forms",
     "license": "BSD-3-Clause, with Google's patent grant (libwebp's COPYING and PATENTS)",
     "pinned_by": "com.facebook.fresco:fresco:3.6.0",
     "used_by": "Fresco's WebP support (`webpsupport`)"},
    # animated-gif's gifimage/Android.mk links the static `gif` built from third-party/giflib
    # (CI run 51719702124); Fresco's gradle.properties sets GIFLIB_VERSION=5.2.1 (run 51723469656).
    # The text comes from the release archive, used only when its SHA-256 matched (run 51808749717).
    {"component": "giflib", "version": "5.2.1", "so": ["libgifimage.so"], "marker": "giflib API",
     "text": "sourceforge/giflib@giflib-5.2.1.tar.gz/giflib-5.2.1/COPYING",
     "text_marker": "Permission is hereby granted, free of charge",
     "license": "MIT (giflib's COPYING)",
     "pinned_by": "com.facebook.fresco:fresco:3.6.0",
     "used_by": "Fresco's animated GIF support (static `gif`)"},
    {"component": "folly", "version": "2024.11.18.00", "so": RN_STATIC_SO, "marker": "folly",
     "toml": "folly", **RN_THIRD_PARTY,
     "text": "facebook/folly@v2024.11.18.00/LICENSE", "text_marker": "Apache License",
     "license": "Apache-2.0", "used_by": "React Native (`folly_runtime`)"},
    {"component": "double-conversion", "version": "1.1.6", "so": RN_STATIC_SO, "marker": "double-conversion",
     "toml": "doubleconversion", **RN_THIRD_PARTY,
     "text": "google/double-conversion@v1.1.6/LICENSE",
     "text_marker": "Redistribution and use in source and binary forms",
     "license": "BSD-3-Clause", "used_by": "React Native, folly"},
    {"component": "fast_float", "version": "8.0.0", "so": RN_STATIC_SO, "marker": "fast_float",
     "toml": "fastFloat", **RN_THIRD_PARTY,
     "text": "fastfloat/fast_float@v8.0.0/LICENSE-MIT", "text_marker": "MIT License",
     "license": "Apache-2.0 OR BSL-1.0 OR MIT (fast_float's three licence files)", "used_by": "folly"},
    {"component": "glog", "version": "0.3.5", "so": RN_STATIC_SO, "marker": "glog",
     "toml": "glog", **RN_THIRD_PARTY,
     "text": "google/glog@v0.3.5/COPYING",
     "text_marker": "Redistribution and use in source and binary forms",
     "license": "BSD-3-Clause (glog's COPYING, which also has a BSD-style notice for `gettimeofday`)",
     "used_by": "React Native, folly"},
    {"component": "fmt", "version": "11.0.2", "so": RN_STATIC_SO, "marker": None,
     "toml": "fmt", **RN_THIRD_PARTY,
     "text": "fmtlib/fmt@11.0.2/LICENSE", "text_marker": "Optional exception to the license",
     "license": "MIT, with fmt's optional exception for compiled code",
     "used_by": "folly (through `folly_runtime`; leaves no marker)"},
    {"component": "boost (headers)", "version": "1_83_0", "so": RN_STATIC_SO, "marker": None,
     "toml": "boost", **RN_THIRD_PARTY,
     "text": "boostorg/boost@boost-1.83.0/LICENSE_1_0.txt", "text_marker": "Boost Software License - Version 1.0",
     "license": "BSL-1.0", "used_by": "folly (through `folly_runtime`; leaves no marker)"},
]

# Header code of the C++ components linked into RN_STATIC_SO, in other native libraries whose own
# builds link no copy (D-G63-G64): their inline functions and templates compiled in, or calls into
# libjsi.so and libreactnative.so. Recorded by hand from CI runs 51842115721 and 51843265941:
# libhermestooling.so links `reactnative jsi hermes-engine::libhermes`; safe-area-context's
# REACTNATIVE_MERGED_SO branch links `fbjni jsi reactnative`, as its NEEDED agrees (no
# libfolly_runtime, no libglog); libappmodules.so and libexpo-modules-core.so link no folly_runtime.
# "google::" counts for glog: gflags is not built into React Native's glog (D-G59-G60 b).
# Each library listed here must carry a marker for each of its components on every ABI it ships
# for; a shipped library outside RN_STATIC_SO with such a marker must be listed here.
HEADER_MARKERS = {"folly": ("folly",), "double-conversion": ("double-conversion",),
                  "fast_float": ("fast_float",), "glog": ("glog", "google:: (glog or gflags)")}
HEADER_CODE = {
    "libappmodules.so": ["folly"],
    "libexpo-modules-core.so": ["double-conversion", "folly"],
    "libhermestooling.so": ["folly", "glog"],
    "libreact_codegen_safeareacontext.so": ["folly", "glog"],
}

ANDROID_TREE = Path("docs") / "notices" / "android-runtime-classpath.txt"
ANDROID_SO = Path("docs") / "notices" / "android-native-libs.txt"
ANDROID_ORIGINS = Path("docs") / "notices" / "android-so-origins.txt"
NPM_TEXTS = Path("docs") / "notices" / "npm-licence-texts.txt"
ANDROID_TEXTS = Path("docs") / "notices" / "android-licence-files.txt"
ANDROID_MARKERS = Path("docs") / "notices" / "android-so-markers.txt"
STATIC_TEXTS = Path("docs") / "notices" / "static-licence-texts.txt"
INSTALLED_TEXTS = Path("docs") / "notices" / "installed-licence-texts.txt"
JS_BUNDLE = Path("docs") / "notices" / "js-bundle-packages.txt"
RN_VERSIONS = Path("node_modules") / "react-native" / "gradle" / "libs.versions.toml"

# Maven group -> licence, for the libraries in the Gradle runtime classpath. Exact group
# match; a key ending in "." matches every group under it. Recorded by hand from each
# project's published licence; a group missing here is an error. CI checks every library's
# own POM against this table (scripts/maven_pom_licenses.py).
MAVEN_GROUP_LICENSES = {
    "androidx.": "Apache-2.0",
    "com.facebook.fbjni": "Apache-2.0",
    "com.facebook.fresco": "MIT",
    "com.facebook.infer.annotation": "MIT",
    "com.facebook.react": "MIT",
    "com.facebook.soloader": "Apache-2.0",
    "com.facebook.yoga": "MIT",
    "com.google.code.findbugs": "Apache-2.0",
    "com.google.guava": "Apache-2.0",
    "com.parse.bolts": "BSD-3-Clause, with Facebook's patent grant (Bolts-Android's LICENSE and PATENTS)",
    "com.squareup.okhttp3": "Apache-2.0",
    "com.squareup.okio": "Apache-2.0",
    "commons-codec": "Apache-2.0",
    "commons-io": "Apache-2.0",
    "expo.modules.asset": "MIT (Expo)",
    "host.exp.exponent": "MIT (Expo)",
    "javax.inject": "Apache-2.0",
    "org.bouncycastle": "Bouncy Castle Licence (MIT-style)",
    "org.jetbrains": "Apache-2.0",
    "org.jetbrains.kotlin": "Apache-2.0",
    "org.jetbrains.kotlinx": "Apache-2.0",
    "org.jspecify": "Apache-2.0",
}

TREE_START = "releaseRuntimeClasspath - "
# "--- g:a:v", "--- g:a:v -> v2", "--- g:a -> v2", "--- g:a:+ -> g2:a2:v2", then an optional marker.
TREE_DEP = re.compile(r"[+\\]--- (?P<coord>[^\s]+)(?: -> (?P<to>[^\s]+))?(?: \((?P<mark>[*cn])\))?\s*$")

GRADLE_DEP = re.compile(r"""^\s*(implementation|api)\s*\(?\s*['"]([^'":\s]+):([^'":\s]+):([^'"\s]+)['"]""")
LICENSE_FILE = re.compile(r"^(LICEN[CS]E|COPYING|NOTICE)([._-].*)?$", re.IGNORECASE)


class NoticeError(Exception):
    pass


def npm_packages(root: Path) -> list[dict]:
    lock = json.loads((root / "package-lock.json").read_text(encoding="utf-8"))
    if lock.get("lockfileVersion") not in (2, 3):
        raise NoticeError("package-lock.json must be lockfileVersion 2 or 3")
    seen: dict[tuple[str, str], dict] = {}
    for path, info in lock.get("packages", {}).items():
        if not path or info.get("dev") or info.get("link"):
            continue
        name = info.get("name") or path.rsplit("node_modules/", 1)[-1]
        version = info.get("version")
        if not version:
            raise NoticeError(f"{path} has no version in package-lock.json")
        lic = info.get("license")
        if not isinstance(lic, str) or not lic.strip():
            lic = "Not declared"
        key = (name, version)
        entry = seen.setdefault(key, {"name": name, "version": version, "license": lic,
                                      "paths": [], "optional": True})
        entry["paths"].append(path)
        entry["optional"] = entry["optional"] and bool(info.get("optional"))
    return sorted(seen.values(), key=lambda e: (e["name"].lower(), e["version"]))


def bundled_packages(root: Path, pkgs: list[dict]) -> set[tuple[str, str]]:
    """The (name, version) pairs of JS_BUNDLE. Each must be an inventoried package: one
    missing from the production install (or marked dev) would ship without a row."""
    path = root / JS_BUNDLE
    if not path.is_file():
        raise NoticeError(f"{JS_BUNDLE.as_posix()} is missing (CI prints it from the release source map)")
    known = {(p["name"], p["version"]) for p in pkgs}
    out: set[tuple[str, str]] = set()
    for n, ln in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not ln.strip() or ln.startswith("#"):
            continue
        where = f"{JS_BUNDLE.as_posix()} line {n}"
        if ln.endswith(" (dev)"):
            raise NoticeError(f"{where}: {ln[:-6]} is a dev package, so it has no row here")
        name, at, version = ln.rpartition("@")
        if not at or not name or not version or name.startswith("@") and "/" not in name \
                or any(c.isspace() for c in ln):
            raise NoticeError(f"{where}: not a name@version line: {ln!r}")
        key = (name, version)
        if key in out:
            raise NoticeError(f"{where}: {ln} is repeated")
        if key not in known:
            raise NoticeError(f"{where}: {ln} is not an inventoried package (package-lock.json)")
        out.add(key)
    if not out:
        raise NoticeError(f"{JS_BUNDLE.as_posix()} names no package")
    return out


def native_dependencies(root: Path) -> list[dict]:
    out = []
    for gradle in sorted((root / "modules").glob("*/android/build.gradle")):
        module = gradle.parent.parent.name
        for line in gradle.read_text(encoding="utf-8").splitlines():
            m = GRADLE_DEP.match(line)
            if not m:
                continue
            group, artifact, version = m.group(2), m.group(3), m.group(4)
            coord = f"{group}:{artifact}"
            known = next((v for k, v in NATIVE_LICENSES.items() if coord.startswith(k)), None)
            if known is None:
                raise NoticeError(f"{module}: no licence recorded for {coord} in NATIVE_LICENSES")
            if coord in NATIVE_TEXTS:
                t = NATIVE_TEXTS[coord]
                check_text(static_texts(root), t["text"], version, t["text_marker"],
                           f"{coord} in NATIVE_TEXTS")
            out.append({"component": known[0], "coordinate": f"{coord}:{version}",
                        "license": known[1], "module": module})
    return out


def parse_android_tree(text: str) -> list[str]:
    """Resolved group:artifact:version coordinates of a Gradle dependencies tree, sorted.

    Reads the releaseRuntimeClasspath section only. Project dependencies and the
    constraint (c) and unresolved (n) lines are skipped; repeats (*) count once.
    """
    lines = text.splitlines()
    try:
        start = next(i for i, ln in enumerate(lines) if ln.startswith(TREE_START))
    except StopIteration:
        raise NoticeError("no releaseRuntimeClasspath section in the Android dependency tree")
    out: set[str] = set()
    for ln in lines[start + 1:]:
        if not ln.strip() or ln.lstrip()[:1] not in ("+", "\\", "|"):
            break
        if "--- project " in ln:
            continue
        m = TREE_DEP.search(ln)
        if not m:
            if "--- " in ln:
                raise NoticeError(f"unrecognised dependency tree line: {ln.strip()}")
            continue
        if m.group("mark") in ("c", "n"):
            continue
        parts = m.group("coord").split(":")
        to = m.group("to")
        if to and ":" in to:
            parts = to.split(":")
        elif to:
            parts = parts[:2] + [to]
        if len(parts) != 3 or not all(parts):
            raise NoticeError(f"unrecognised dependency tree line: {ln.strip()}")
        out.add(":".join(parts))
    if not out:
        raise NoticeError("the Android dependency tree lists no libraries")
    return sorted(out)


def maven_license(group: str) -> str:
    if group in MAVEN_GROUP_LICENSES:
        return MAVEN_GROUP_LICENSES[group]
    for key, lic in MAVEN_GROUP_LICENSES.items():
        if key.endswith(".") and group.startswith(key):
            return lic
    raise NoticeError(f"no licence recorded for Maven group {group} in MAVEN_GROUP_LICENSES")


def android_libraries(root: Path) -> list[dict]:
    path = root / ANDROID_TREE
    if not path.is_file():
        raise NoticeError(f"{ANDROID_TREE} is missing")
    return [{"coordinate": c, "license": maven_license(c.split(":")[0])}
            for c in parse_android_tree(path.read_text(encoding="utf-8"))]


ENTRY_HEADER = re.compile(r"^===== (?P<coord>\S+) \([^)]*\): (?P<archive>[^!\s]+)!/(?P<entry>\S+) \[[0-9a-f]+\]$")


def licence_file_entries(text: str) -> dict[tuple[str, str], str]:
    """(coordinate, entry path) -> text of each entry in an ANDROID_TEXTS file."""
    out: dict[tuple[str, str], str] = {}
    key, body = None, []
    for ln in text.splitlines() + ["===== end"]:
        if ln.startswith("===== "):
            if key is not None:
                out[key] = "\n".join(body).strip("\n")
            m = ENTRY_HEADER.match(ln)
            if ln != "===== end" and not m:
                raise NoticeError(f"unrecognised entry header in {ANDROID_TEXTS}: {ln}")
            key, body = ((m.group("coord"), m.group("entry")) if m else None), []
        elif key is not None:
            body.append(ln)
    return out


def embedded_components(root: Path, android: list[dict]) -> list[dict]:
    versions = {a["coordinate"].rsplit(":", 1)[0]: a["coordinate"] for a in android}
    out, entries = [], None
    for comp in EMBEDDED_COMPONENTS:
        coord = versions.get(comp["library"])
        if coord is None:
            continue
        if entries is None:
            path = root / ANDROID_TEXTS
            if not path.is_file():
                raise NoticeError(f"{ANDROID_TEXTS} is missing; it is the evidence for {comp['component']}")
            entries = licence_file_entries(path.read_text(encoding="utf-8"))
        text = entries.get((coord, comp["entry"]))
        if text is None:
            raise NoticeError(f"{ANDROID_TEXTS} has no {comp['entry']} for {coord}; "
                              "recheck EMBEDDED_COMPONENTS against the library's licence files")
        if text.startswith("(same text as "):
            raise NoticeError(f"{coord} {comp['entry']} is a pointer to another copy; record the first copy")
        if comp["marker"] not in text:
            raise NoticeError(f"{coord} {comp['entry']} no longer says {comp['marker']!r}; "
                              "recheck its licence in EMBEDDED_COMPONENTS")
        out.append({"component": comp["component"], "coordinate": coord,
                    "entry": comp["entry"], "license": comp["license"], "used_by": comp["used_by"]})
    return out


LIST_HEADER = re.compile(r"^Libraries without (?:an archive|a licence file in the archive): (?P<n>\d+)$")
LIST_ITEM = re.compile(r"^  - (?P<coord>\S+)(?: \(.*\))?$")
NPM_HEADER = re.compile(r"^===== (?P<name>\S+) (?P<version>\S+) \([^)]*\): \S+$")


def libraries_without_files(text: str) -> list[str]:
    """The libraries an ANDROID_TEXTS file lists at the top as without an archive or a licence file."""
    out: list[str] = []
    expected, got = None, 0
    for ln in text.splitlines() + ["Libraries without an archive: 0"]:
        if ln.startswith("===== "):
            break
        m = LIST_HEADER.match(ln)
        if m:
            if expected is not None and got != expected:
                raise NoticeError(f"{ANDROID_TEXTS}: a list says {expected} libraries and has {got}")
            expected, got = int(m["n"]), 0
            continue
        item = LIST_ITEM.match(ln)
        if item and expected is not None:
            out.append(item["coord"])
            got += 1
    if expected is not None and got != expected:
        raise NoticeError(f"{ANDROID_TEXTS}: a list says {expected} libraries and has {got}")
    return out


def parse_npm_texts(text: str) -> dict[str, tuple[str, str]]:
    """Entry heading (after "===== ") -> (version, text), from an NPM_TEXTS file."""
    out: dict[str, tuple[str, str]] = {}
    key, version, body = None, "", []
    for ln in text.splitlines() + ["===== end"]:
        if ln.startswith("===== "):
            if key is not None:
                out[key] = (version, "\n".join(body).strip("\n"))
            m = NPM_HEADER.match(ln)
            key, version, body = (ln[6:], m["version"], []) if m else (None, "", [])
        elif key is not None:
            body.append(ln)
    return out


def android_library_texts(root: Path, android: list[dict]) -> tuple[list[tuple[dict, list[str]]], list[str], list[str]]:
    """Each ANDROID_LIBRARY_TEXTS rule with the libraries it covers, the libraries pending a text, and
    the libraries whose only licence files are EMBEDDED_COMPONENTS entries."""
    if not android:
        return [], [], []
    path = root / ANDROID_TEXTS
    if not path.is_file():
        raise NoticeError(f"{ANDROID_TEXTS} is missing; copy it from the APK job's log")
    text = path.read_text(encoding="utf-8")
    listed = libraries_without_files(text)
    entries = licence_file_entries(text)
    embedded = {(c["library"], c["entry"]) for c in EMBEDDED_COMPONENTS}
    own = {coord for coord, entry in entries if (coord.rsplit(":", 1)[0], entry) not in embedded}
    licences = {a["coordinate"]: a["license"] for a in android}
    for coord in listed:
        if coord not in licences:
            raise NoticeError(f"{ANDROID_TEXTS} lists {coord}, which {ANDROID_TREE} doesn't have; "
                              "copy the file from the APK job's log")
    with_entries = {coord for coord, _ in entries}
    missing = [c for c in licences if c not in with_entries and c not in listed]
    if missing:
        raise NoticeError(f"{ANDROID_TEXTS} doesn't have {', '.join(missing)}; copy the file from the APK job's log")
    need = sorted(c for c in licences if c not in own)
    covered: dict[int, list[str]] = {}
    pending: list[str] = []
    loaded: dict[str, dict[str, tuple[str, str]]] = {}
    rules = list(enumerate(ANDROID_LIBRARY_TEXTS))
    for coord in need:
        hit = next((i for i, r in rules if "prefix" in r and coord.startswith(r["prefix"])), None)
        if hit is None:
            hit = next((i for i, r in rules if "license" in r and r["license"] == licences[coord]), None)
        waiting = [p for p in ANDROID_TEXTS_PENDING if coord.startswith(p)]
        if hit is not None and waiting:
            raise NoticeError(f"{coord} is in ANDROID_TEXTS_PENDING but has a text in ANDROID_LIBRARY_TEXTS")
        if hit is None:
            if not waiting:
                raise NoticeError(f"{coord} ({licences[coord]}) ships no licence file and has no text: add it "
                                  "to ANDROID_LIBRARY_TEXTS, or to ANDROID_TEXTS_PENDING")
            pending.append(coord)
            continue
        covered.setdefault(hit, []).append(coord)
    out = []
    for i, coords in sorted(covered.items()):
        r = ANDROID_LIBRARY_TEXTS[i]
        name = STATIC_TEXTS if r["file"] == "static" else NPM_TEXTS
        if r["file"] not in loaded:
            if not (root / name).is_file():
                raise NoticeError(f"{name} is missing; it holds {r['name']}")
            raw = (root / name).read_text(encoding="utf-8")
            loaded[r["file"]] = parse_static_texts(raw) if r["file"] == "static" else parse_npm_texts(raw)
        texts = loaded[r["file"]]
        what = f"ANDROID_LIBRARY_TEXTS ({r['name']})"
        for part in [r, *r.get("also", [])]:
            if r["same_version"]:
                for coord in coords:
                    check_text(texts, part["text"], coord.rsplit(":", 1)[1], part["markers"][0],
                               f"{coord} in {what}", name)
            for marker in part["markers"]:
                found = texts.get(part["text"])
                check_text(texts, part["text"], found[0].split(" ")[0] if found else "", marker, what, name)
        out.append((r, coords))
    only_embedded = sorted(c for c in need if c in with_entries)
    return out, pending, only_embedded


def apache_notice_sources(coords: list[str]) -> tuple[list[tuple[dict, list[str]]], list[str]]:
    """The APACHE_NOTICE_SOURCES entries with the libraries of `coords` each covers (prefix and version
    both match), and the libraries none covers."""
    checked: dict[int, list[str]] = {}
    unchecked: list[str] = []
    for coord in sorted(coords):
        version = coord.rsplit(":", 1)[1]
        hit = next((i for i, s in enumerate(APACHE_NOTICE_SOURCES)
                    if coord.startswith(_prefixes(s)) and version == s["version"]), None)
        if hit is None:
            unchecked.append(coord)
        else:
            checked.setdefault(hit, []).append(coord)
    return [(APACHE_NOTICE_SOURCES[i], c) for i, c in sorted(checked.items())], unchecked


def _prefixes(source: dict) -> tuple[str, ...]:
    """An APACHE_NOTICE_SOURCES entry's prefixes (`prefix` is a string or a tuple of them)."""
    p = source["prefix"]
    return (p,) if isinstance(p, str) else tuple(p)


def apache_notice_sentence(coords: list[str]) -> str:
    """What the notices say about NOTICE files for the Apache-2.0 libraries without a licence file."""
    checked, unchecked = apache_notice_sources(coords)
    out = " These Apache-2.0 libraries ship no NOTICE file either."
    if checked:
        named = [f"{s['project']} (`{s['source']}`{', ' + s['note'] if s.get('note') else ''}, "
                 f"{len(c)} librar{'ies' if len(c) > 1 else 'y'})" for s, c in checked]
        out += (f" The source repositories of {and_list(named)} have no NOTICE file at the root at those "
                "revisions (CI logs the files there; read by hand, see `docs/DECISIONS.md`).")
    if unchecked:
        androidx = [c for c in unchecked if c.startswith("androidx.")]
        rest = [f"`{c}`" for c in unchecked if not c.startswith("androidx.")]
        other = " other" if any(p.startswith("androidx.") for s, _ in checked for p in _prefixes(s)) else ""
        if len(androidx) > 1:
            rest.insert(0, f"the {len(androidx)}{other} `androidx.*` libraries")
        else:
            rest = [f"`{c}`" for c in androidx] + rest
        out += f" Whether the source of {and_list(rest)} has a NOTICE file to pass on is not checked yet."
    return out


def parse_native_libs(text: str) -> dict[str, set[str]]:
    """.so name -> the libraries it needs, merged over ABIs ("<abi>/<name>.so: a.so, b.so")."""
    out: dict[str, set[str]] = {}
    for ln in text.splitlines():
        if not ln.strip() or ln.startswith("#"):
            continue
        m = re.fullmatch(r"[^/\s]+/(?P<so>[^/\s:]+\.so): (?P<needs>.+)", ln)
        if not m:
            raise NoticeError(f"{ANDROID_SO}: unrecognised line {ln!r}")
        needs = set() if m["needs"] == "(none)" else set(m["needs"].split(", "))
        out.setdefault(m["so"], set()).update(needs)
    return out


def native_libs(root: Path) -> dict[str, set[str]]:
    path = root / ANDROID_SO
    if not path.is_file():
        raise NoticeError(f"{ANDROID_SO} is missing; copy it from the APK job's log")
    return parse_native_libs(path.read_text(encoding="utf-8"))


def native_abis(root: Path) -> dict[str, set[str]]:
    """.so name -> the ABIs the APK ships it for, from ANDROID_SO."""
    out: dict[str, set[str]] = {}
    for ln in (root / ANDROID_SO).read_text(encoding="utf-8").splitlines():
        if ln.strip() and not ln.startswith("#"):
            abi, _, rest = ln.partition("/")
            out.setdefault(rest.split(":", 1)[0], set()).add(abi)
    return out


ORIGIN_LINE = re.compile(r"^(?P<so>[^\s\[]+\.so) \[(?P<abis>[^\]]+)\]: (?P<rest>.+)$")
ORIGIN_ITEM = re.compile(r"^(?P<origin>(?:maven|built|ndk) \S+) \[(?P<abis>[^\]]+)\]$")


def parse_origins(text: str) -> dict[str, dict]:
    """.so name -> {"abis": set, "origins": {origin: set of abis}} from an ANDROID_ORIGINS file."""
    out: dict[str, dict] = {}
    for ln in text.splitlines():
        if not ln.strip() or ln.startswith("#"):
            continue
        m = ORIGIN_LINE.match(ln)
        if not m or m["so"] in out:
            raise NoticeError(f"{ANDROID_ORIGINS}: unrecognised or repeated line {ln!r}")
        origins: dict[str, set[str]] = {}
        if m["rest"] != "(unknown)":
            for item in m["rest"].split("; "):
                im = ORIGIN_ITEM.match(item)
                if not im:
                    raise NoticeError(f"{ANDROID_ORIGINS}: unrecognised origin {item!r}")
                origins[im["origin"]] = set(im["abis"].split(", "))
        out[m["so"]] = {"abis": set(m["abis"].split(", ")), "origins": origins}
    return out


def so_components(root: Path, origins: dict[str, dict] | None = None) -> list[dict]:
    libs = native_libs(root)
    out = []
    for comp in SO_COMPONENTS:
        if comp["so"] not in libs:
            continue
        if comp["so"] not in libs.get(comp["needed_by"], set()):
            raise NoticeError(f"{ANDROID_SO}: {comp['needed_by']} no longer needs {comp['so']}; "
                              "recheck SO_COMPONENTS")
        if "origin" in comp and origins is not None:
            found = origins.get(comp["so"], {}).get("origins", {})
            if not any(o.startswith(comp["origin"]) for o in found):
                raise NoticeError(f"{ANDROID_ORIGINS}: {comp['so']} has no origin {comp['origin']}...; "
                                  "recheck SO_COMPONENTS")
        src = root / comp["source"]
        if src.is_file() and comp["line"] not in src.read_text(encoding="utf-8"):
            raise NoticeError(f"{comp['source']} no longer has {comp['line']!r}; recheck SO_COMPONENTS")
        if "version" in comp:
            if comp["version"] not in comp["line"]:
                raise NoticeError(f"SO_COMPONENTS: {comp['so']} has version {comp['version']!r}, "
                                  f"which its line {comp['line']!r} doesn't name")
            check_text(static_texts(root), comp["text"], comp["version"], comp["text_marker"],
                       f"{comp['so']} in SO_COMPONENTS")
        if "installed" in comp:
            if comp["installed_version"] not in comp["line"]:
                raise NoticeError(f"SO_COMPONENTS: {comp['so']} has installed_version "
                                  f"{comp['installed_version']!r}, which its line {comp['line']!r} doesn't name")
            texts = installed_texts(root)
            for t in comp["installed"]:
                check_text(texts, t["text"], comp["installed_version"], t["text_marker"],
                           f"{comp['so']} in SO_COMPONENTS", INSTALLED_TEXTS)
        out.append(comp)
    return out


TOML_LINE = re.compile(r'^\s*(?P<key>[A-Za-z0-9_.-]+)\s*=\s*"(?P<value>[^"]*)"\s*(?:#.*)?$')


def parse_toml_versions(text: str) -> dict[str, str]:
    """key = "value" lines of the [versions] table of a Gradle version catalog."""
    out, section = {}, None
    for ln in text.splitlines():
        stripped = ln.strip()
        if stripped.startswith("["):
            section = stripped
            continue
        if section == "[versions]" and (m := TOML_LINE.match(ln)):
            out[m["key"]] = m["value"]
    return out


def parse_markers(text: str) -> dict[str, set[str]]:
    """"<abi>/<name>.so" -> its marker labels, from an ANDROID_MARKERS file."""
    out: dict[str, set[str]] = {}
    for ln in text.splitlines():
        if not ln.strip() or ln.startswith("#"):
            continue
        m = re.fullmatch(r"(?P<lib>[^/\s]+/[^/\s:]+\.so): (?P<rest>.+)", ln)
        if not m or m["lib"] in out:
            raise NoticeError(f"{ANDROID_MARKERS}: unrecognised or repeated line {ln!r}")
        out[m["lib"]] = set() if m["rest"] == "(none)" else set(m["rest"].split("; "))
    return out


STATIC_HEADER = re.compile(r"^===== (?P<comp>.+?) (?P<version>\S+): (?P<key>[\w.-]+/[\w.-]+@[\w./-]+)$")


def parse_static_texts(text: str, name: Path = STATIC_TEXTS) -> dict[str, tuple[str, str]]:
    """"<repo>@<tag>/<path>" -> (version, text), from a STATIC_TEXTS (or INSTALLED_TEXTS) file.
    Components built from one commit (the Expo modules) name the same file: a key may repeat
    with the same text, and its version is then their versions joined by spaces, in order."""
    out: dict[str, tuple[str, str]] = {}
    key, version, body = None, "", []
    for ln in text.splitlines() + ["===== end 0: end/end@end"]:
        m = STATIC_HEADER.match(ln)
        if m:
            if key is not None:
                got = "\n".join(body)
                if key in out:
                    if out[key][1] != got:
                        raise NoticeError(f"{name}: {key} is listed twice with different texts")
                    out[key] = (f"{out[key][0]} {version}", got)
                else:
                    out[key] = (version, got)
            key, version, body = m["key"], m["version"], []
        elif key is not None:
            body.append(ln)
    return out


def static_texts(root: Path) -> dict[str, tuple[str, str]]:
    path = root / STATIC_TEXTS
    if not path.is_file():
        raise NoticeError(f"{STATIC_TEXTS} is missing; copy it from the APK job's log")
    return parse_static_texts(path.read_text(encoding="utf-8"))


def installed_texts(root: Path) -> dict[str, tuple[str, str]]:
    path = root / INSTALLED_TEXTS
    if not path.is_file():
        raise NoticeError(f"{INSTALLED_TEXTS} is missing; copy it from the APK job's log")
    return parse_static_texts(path.read_text(encoding="utf-8"), INSTALLED_TEXTS)


def check_text(texts: dict[str, tuple[str, str]], key: str, version: str, marker: str, what: str,
               name: Path = STATIC_TEXTS) -> None:
    """The fetched entry `key` of the texts file `name` is at `version` (one of its versions, for a
    file several components share) and contains `marker`."""
    found = texts.get(key)
    if found is None or found[1].startswith("(not fetched"):
        raise NoticeError(f"{name} has no text for {key}; recheck {what}")
    if version not in found[0].split(" "):
        raise NoticeError(f"{name}: {key} is for version {found[0]}, {what} has {version}")
    if marker not in found[1]:
        raise NoticeError(f"{key} no longer says {marker!r}; recheck its licence")


def static_components(root: Path) -> list[dict]:
    """The STATIC_COMPONENTS rows whose libraries ship, each checked against the evidence files."""
    abis = native_abis(root)
    rows = [c for c in STATIC_COMPONENTS if all(so in abis for so in c["so"])]
    if not rows:
        return []
    for name in (ANDROID_MARKERS, STATIC_TEXTS):
        if not (root / name).is_file():
            raise NoticeError(f"{name} is missing; copy it from the APK job's log")
    markers = parse_markers((root / ANDROID_MARKERS).read_text(encoding="utf-8"))
    texts = parse_static_texts((root / STATIC_TEXTS).read_text(encoding="utf-8"))
    tree = set(parse_android_tree((root / ANDROID_TREE).read_text(encoding="utf-8")))
    toml_path = root / RN_VERSIONS
    toml = parse_toml_versions(toml_path.read_text(encoding="utf-8")) if toml_path.is_file() else None
    out = []
    for c in rows:
        name = f"{c['component']} {c['version']}"
        if c["marker"] is not None:
            for so in c["so"]:
                for abi in sorted(abis[so]):
                    if c["marker"] not in markers.get(f"{abi}/{so}", set()):
                        raise NoticeError(f"{ANDROID_MARKERS}: {abi}/{so} has no marker {c['marker']!r}; "
                                          f"recheck {name} in STATIC_COMPONENTS")
        check_text(texts, c["text"], c["version"], c["text_marker"], f"{name} in STATIC_COMPONENTS")
        if "pinned_by" in c and c["pinned_by"] not in tree:
            raise NoticeError(f"{ANDROID_TREE} no longer has {c['pinned_by']}, whose build vendors "
                              f"{name}; recheck STATIC_COMPONENTS")
        if "source" in c:
            src = root / c["source"]
            if src.is_file() and c["line"] not in src.read_text(encoding="utf-8"):
                raise NoticeError(f"{c['source']} no longer has {c['line']!r}; recheck STATIC_COMPONENTS")
        if "toml" in c and toml is not None and toml.get(c["toml"]) != c["version"]:
            raise NoticeError(f"{RN_VERSIONS}: {c['toml']} is {toml.get(c['toml'])!r}, the row for "
                              f"{c['component']} has {c['version']!r}")
        out.append(c)
    return out


def header_code(root: Path, statics: list[dict]) -> dict[str, list[dict]]:
    """.so name -> the static rows whose header code it has (HEADER_CODE, checked against the markers)."""
    rows = {c["component"]: c for c in statics if c["so"] == RN_STATIC_SO}
    if not rows:
        return {}
    abis = native_abis(root)
    markers = parse_markers((root / ANDROID_MARKERS).read_text(encoding="utf-8"))
    out: dict[str, list[dict]] = {}
    for so in sorted(abis):
        if so in RN_STATIC_SO:
            continue
        listed = HEADER_CODE.get(so, [])
        for comp in listed:
            if comp not in rows:
                raise NoticeError(f"HEADER_CODE: {so} lists {comp}, which is not linked into "
                                  f"{', '.join(RN_STATIC_SO)}; recheck HEADER_CODE")
        for comp, labels in HEADER_MARKERS.items():
            seen = [abi for abi in sorted(abis[so]) if set(labels) & markers.get(f"{abi}/{so}", set())]
            if comp in listed and seen != sorted(abis[so]):
                missing = next(abi for abi in sorted(abis[so]) if abi not in seen)
                raise NoticeError(f"{ANDROID_MARKERS}: {missing}/{so} has no marker of {comp}; "
                                  "recheck HEADER_CODE")
            if comp not in listed and seen and comp in rows:
                raise NoticeError(f"{ANDROID_MARKERS}: {seen[0]}/{so} has a marker of {comp}, which "
                                  "HEADER_CODE doesn't list for it; check its build and add it")
        if listed:
            out[so] = [c for c in statics if c["component"] in listed and c["so"] == RN_STATIC_SO]
    return out


def account_native_libs(root: Path, android: list[dict], pkgs: list[dict]) -> list[dict]:
    """Every .so of the APK with what accounts for it in the notices; an unaccounted one is an error."""
    native_libs(root)  # checks the file exists and every line parses
    abis = native_abis(root)
    path = root / ANDROID_ORIGINS
    if not path.is_file():
        raise NoticeError(f"{ANDROID_ORIGINS} is missing; copy it from the APK job's log")
    origins = parse_origins(path.read_text(encoding="utf-8"))
    if set(origins) != set(abis):
        diff = sorted(set(origins) ^ set(abis))
        raise NoticeError(f"{ANDROID_ORIGINS} and {ANDROID_SO} list different libraries ({', '.join(diff)}); "
                          "copy both from the same APK job")
    tree = {a["coordinate"] for a in android}
    versions: dict[str, list[dict]] = {}
    for p in pkgs:
        versions.setdefault(p["name"], []).append(p)
    comps = {c["so"]: c for c in so_components(root, origins)}
    statics = static_components(root)
    headers = header_code(root, statics)

    def package(name: str, so: str) -> str:
        found = versions.get(name)
        if not found:
            raise NoticeError(f"{so}: {name} is not in package-lock.json; recheck BUILT_SO/BUILT_PROJECTS")
        return ", ".join(f"{p['name']} {p['version']} ({p['license']})" for p in found)

    out = []
    for so in sorted(abis):
        info = origins[so]
        if info["abis"] != abis[so]:
            raise NoticeError(f"{ANDROID_ORIGINS}: {so} is for {sorted(info['abis'])}, the APK ships "
                              f"{sorted(abis[so])}; copy both from the same APK job")
        found = info["origins"]
        maven = sorted(o.split(" ", 1)[1] for o, a in found.items()
                       if o.startswith("maven ") and a == abis[so] and o.split(" ", 1)[1] in tree)
        built = {o.split(" ", 1)[1] for o, a in found.items() if o.startswith("built ") and a == abis[so]}
        if so in comps:
            listed = f"Native components: {comps[so]['component']}"
        elif maven:
            listed = "Android libraries: " + ", ".join(f"`{c}`" for c in maven)
        elif so in BUILT_SO and BUILT_SO[so]["project"] in built:
            listed = "JavaScript packages: " + package(BUILT_SO[so]["package"], so) + \
                f", built in `{BUILT_SO[so]['project']}`"
        elif len(built & set(BUILT_PROJECTS)) == 1:
            project = next(iter(built & set(BUILT_PROJECTS)))
            listed = "JavaScript packages: " + package(BUILT_PROJECTS[project], so) + f", built in `{project}`"
        else:
            shown = "; ".join(sorted(found)) or "(unknown)"
            raise NoticeError(f"{so} is not accounted for in the notices (origins: {shown}); add it to "
                              "SO_COMPONENTS, BUILT_SO or BUILT_PROJECTS")
        linked = [f"{c['component']} {c['version']}" for c in statics if so in c["so"]]
        if linked:
            listed += "; statically linked: " + ", ".join(linked)
        if so in headers:
            listed += "; header code: " + ", ".join(f"{c['component']} {c['version']}" for c in headers[so])
        out.append({"so": so, "abis": sorted(abis[so]), "listed": listed})
    return out


def compare_android_tree(root: Path, built: Path) -> int:
    committed = set(parse_android_tree((root / ANDROID_TREE).read_text(encoding="utf-8")))
    current = set(parse_android_tree(built.read_text(encoding="utf-8")))
    if committed == current:
        print(f"{ANDROID_TREE} matches the build ({len(current)} libraries)")
        return 0
    print(f"{ANDROID_TREE} is stale: copy the build's releaseRuntimeClasspath tree into it and "
          "run python3 scripts/generate_notices.py", file=sys.stderr)
    for c in sorted(current - committed):
        print(f"  added: {c}", file=sys.stderr)
    for c in sorted(committed - current):
        print(f"  removed: {c}", file=sys.stderr)
    return 1


def uses_sqlcipher(root: Path) -> bool:
    app = json.loads((root / "app.json").read_text(encoding="utf-8"))
    for plugin in app.get("expo", {}).get("plugins", []):
        if isinstance(plugin, list) and plugin and plugin[0] == "expo-sqlite":
            opts = plugin[1] if len(plugin) > 1 and isinstance(plugin[1], dict) else {}
            return bool(opts.get("useSQLCipher"))
    return False


CIPHER_VERSION_LINE = r"^#define +CIPHER_VERSION_NUMBER +{}\s*$"


def check_sqlcipher(root: Path, pkgs: list[dict]) -> None:
    """SQLCIPHER matches the lockfile's expo-sqlite, the installed source (when present) and its text."""
    c = SQLCIPHER
    if f"@{c['expo_sqlite']}/" not in c["text"]:
        raise NoticeError(f"SQLCIPHER: its text {c['text']!r} isn't for expo-sqlite {c['expo_sqlite']}")
    locked = {p["version"] for p in pkgs if p["name"] == "expo-sqlite"}
    if locked and locked != {c["expo_sqlite"]}:
        raise NoticeError(f"package-lock.json has expo-sqlite {', '.join(sorted(locked))}, SQLCIPHER has "
                          f"{c['expo_sqlite']}; recheck SQLCIPHER")
    src = root / c["source"]
    if src.is_file():
        line = re.compile(CIPHER_VERSION_LINE.format(re.escape(c["version"])), re.MULTILINE)
        if not line.search(src.read_text(encoding="utf-8", errors="replace")):
            raise NoticeError(f"{c['source']} doesn't define CIPHER_VERSION_NUMBER {c['version']}; "
                              "recheck SQLCIPHER")
    check_text(installed_texts(root), c["text"], c["version"], c["text_marker"], "SQLCIPHER", INSTALLED_TEXTS)


def and_list(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def render(root: Path) -> str:
    pkgs = npm_packages(root)
    bundled = bundled_packages(root, pkgs)
    native = native_dependencies(root)
    android = android_libraries(root)
    by_license: dict[str, list[dict]] = {}
    for p in pkgs:
        by_license.setdefault(p["license"], []).append(p)
    sos = so_components(root)
    with_text, without_text, installed = [], [], []
    for n in native:
        (with_text if n["coordinate"].rpartition(":")[0] in NATIVE_TEXTS else without_text).append(n["component"])
    for c in sos:
        (with_text if "text" in c else installed if "installed" in c else without_text).append(c["name"])
    sqlcipher = uses_sqlcipher(root)
    if sqlcipher:
        check_sqlcipher(root, pkgs)
        installed.insert(0, "SQLCipher")
    embedded = embedded_components(root, android)
    lib_texts, lib_pending, lib_embedded = android_library_texts(root, android)
    n_without = sum(len(c) for _, c in lib_texts) + len(lib_pending)
    tied = [f"{r['name']} (entr{'ies' if r.get('also') else 'y'} "
            f"{and_list([f'`{k}`' for k in [r['text'], *(a['text'] for a in r.get('also', []))]])}"
            f"{' in `' + (STATIC_TEXTS if r['file'] == 'static' else NPM_TEXTS).as_posix() + '`'}) for "
            + (f"the {len(c)} {r['license']} libraries" if "license" in r else
               f"`{c[0]}`" if len(c) == 1 else f"the {len(c)} `{r['prefix'].rstrip(':')}` libraries")
            for r, c in lib_texts]

    lines = [
        "# Third-party notices",
        "",
        "Everwilt-App uses the open-source software listed here. This file is generated by "
        "`scripts/generate_notices.py`; do not edit it by hand. Run "
        "`python3 scripts/generate_notices.py` after any dependency change (CI fails when it is stale).",
        "",
        "Everwilt-App's own code and art are not covered by these licences.",
        "",
        f"The licence texts of the JS packages, copied by CI from each installed package's own "
        f"LICENSE, LICENCE, COPYING or NOTICE files, are in `{NPM_TEXTS.as_posix()}` (CI fails when "
        "they change). Not complete yet: the packages that ship no licence file are listed at the top "
        "of that file without a text.",
        "",
        f"The LICENSE and NOTICE files shipped inside the Android libraries' own jars and AARs, "
        f"copied by CI from the Gradle cache, are in `{ANDROID_TEXTS.as_posix()}`."
        + (f" {n_without} libraries ship no licence file of their own (listed at the top of that file"
           + "".join(f"; and `{c}`, whose only one is the notice of "
                     + next(e["component"] for e in EMBEDDED_COMPONENTS if c.startswith(e["library"] + ":"))
                     for c in lib_embedded) + ")." if n_without else "")
        + (f" Their licence texts: {'; '.join(tied)}." if tied else "")
        + (f" Not included yet: the texts of {and_list([f'`{c}`' for c in lib_pending])}." if lib_pending else "")
        + "".join(apache_notice_sentence(c) for r, c in lib_texts if r.get("license") == "Apache-2.0"),
        "",
        "The licence files of the code linked statically into the native libraries"
        + (f" and of {and_list(with_text)}" if with_text else "")
        + f", fetched by CI at the tags matching the build's versions, are in `{STATIC_TEXTS.as_posix()}`."
        + (f" Not included yet: the texts of {and_list(without_text)}." if without_text else ""),
        "",
    ]
    if installed:
        lines += [
            f"The licence texts of {and_list(installed)}, copied by CI from the files the build used "
            "(the source expo-sqlite vendors; the toolchain NOTICE of the NDK whose `libc++_shared.so` "
            f"the APK ships), are in `{INSTALLED_TEXTS.as_posix()}` (CI fails when they change).",
            "",
        ]
    lines += [
        "## Native components",
        "",
        "| Component | Artifact | Licence | Used by |",
        "|---|---|---|---|",
    ]
    for n in native:
        lines.append(f"| {n['component']} | `{n['coordinate']}` | {n['license']} | {n['module']} |")
    for e in embedded:
        lines.append(f"| {e['component']} | inside `{e['coordinate']}` (`{e['entry']}`) | "
                     f"{e['license']} | {e['used_by']} |")
    accounted = account_native_libs(root, android, pkgs)
    for s in sos:
        lines.append(f"| {s['component']} | `{s['so']}` in the APK | {s['license']} | {s['used_by']} |")
    statics = static_components(root)
    headers = header_code(root, statics)
    for c in statics:
        where = ", ".join(f"`{so}`" for so in c["so"])
        inside = [so for so in sorted(headers) if c in headers[so]]
        if inside:
            where += "; header code in " + ", ".join(f"`{so}`" for so in inside)
        lines.append(f"| {c['component']} {c['version']} | linked into {where} | {c['license']} | {c['used_by']} |")
    if sqlcipher:
        lines.append(f"| SQLCipher Community Edition {SQLCIPHER['version']} (Zetetic LLC), built on SQLite | "
                     f"bundled by expo-sqlite {SQLCIPHER['expo_sqlite']} (`useSQLCipher`) | "
                     "BSD-3-Clause (Zetetic LLC); SQLite is public domain | encrypted database |")
    lines += [
        "",
        "## Native libraries in the APK",
        "",
        f"Every native library of the release APK (`{ANDROID_SO.as_posix()}`), with where it is "
        f"listed in this file (from `{ANDROID_ORIGINS.as_posix()}`), and the third-party code it links in "
        "statically where the build shows it. \"Header code\" marks a component of `libjsi.so` and "
        "`libreactnative.so` that another library's own build doesn't link, but whose names that library "
        f"carries (`{ANDROID_MARKERS.as_posix()}`): its inline functions and templates compiled in, or "
        "calls into those two libraries.",
        "",
        "| Library | ABIs | Listed under |",
        "|---|---|---|",
    ]
    for a in accounted:
        lines.append(f"| `{a['so']}` | {', '.join(a['abis'])} | {a['listed']} |")
    by_android: dict[str, list[str]] = {}
    for a in android:
        by_android.setdefault(a["license"], []).append(a["coordinate"])
    a_order = sorted(by_android, key=lambda k: (-len(by_android[k]), k))
    lines += [
        "",
        "## Android libraries",
        "",
        f"{len(android)} libraries in the Android app's Gradle runtime classpath "
        f"(`{ANDROID_TREE.as_posix()}`), grouped by licence. These include the native parts of "
        "React Native, Hermes, Expo and AndroidX; the native components above are among them.",
        "",
        "| Licence | Libraries |",
        "|---|---|",
    ]
    for lic in a_order:
        lines.append(f"| {lic} | {len(by_android[lic])} |")
    for lic in a_order:
        lines += ["", f"### {lic}", ""]
        lines += [f"- `{c}`" for c in by_android[lic]]
    lines += [
        "",
        "## JavaScript packages",
        "",
        f"{len(pkgs)} packages from `package-lock.json` (production install, so this includes build "
        "tools that are not part of the app), grouped by the licence each package declares. "
        "Optional packages are platform-specific builds that are installed only on matching machines.",
        "",
        f"{len(bundled)} of them {'has' if len(bundled) == 1 else 'have'} code in the app's JavaScript bundle, marked \"(in the JS bundle)\" "
        f"(from the release build's source map, `{JS_BUNDLE.as_posix()}`). The others are not in the JS "
        "bundle; some of them ship native code, which the tables above list.",
        "",
    ]
    order = sorted(by_license, key=lambda k: (-len(by_license[k]), k))
    lines.append("| Licence | Packages | In the JS bundle |")
    lines.append("|---|---|---|")
    for lic in order:
        n_bundled = sum((p["name"], p["version"]) in bundled for p in by_license[lic])
        lines.append(f"| {lic} | {len(by_license[lic])} | {n_bundled} |")
    for lic in order:
        lines += ["", f"### {lic}", ""]
        for p in by_license[lic]:
            opt = " (optional)" if p["optional"] else ""
            js = " (in the JS bundle)" if (p["name"], p["version"]) in bundled else ""
            lines.append(f"- {p['name']} {p['version']}{opt}{js}")
    lines.append("")
    return "\n".join(lines)


def collect_texts(root: Path, pkgs: list[dict]) -> tuple[str, list[str]]:
    parts, missing = [], []
    for p in pkgs:
        found = False
        for path in p["paths"]:
            d = root / path
            if not d.is_dir():
                continue
            files = sorted(f for f in d.iterdir() if f.is_file() and LICENSE_FILE.match(f.name))
            for f in files:
                found = True
                text = f.read_text(encoding="utf-8", errors="replace").strip()
                parts += [f"===== {p['name']} {p['version']} ({p['license']}): {f.name}", text, ""]
            if found:
                break
        if not found:
            installed = any((root / path).is_dir() for path in p["paths"])
            missing.append(f"{p['name']} {p['version']} ({p['license']})"
                           + ("" if installed else ": not installed on this machine"))
    header = ["Third-party licence texts, collected from node_modules by scripts/generate_notices.py.",
              f"Packages without a licence file: {len(missing)}"]
    header += [f"  - {m}" for m in missing]
    return "\n".join(header + ["", ""] + parts), missing


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="fail if THIRD_PARTY_NOTICES.md is stale")
    ap.add_argument("--texts", metavar="OUT", help="also write the licence texts from node_modules")
    ap.add_argument("--android-tree", metavar="FILE",
                    help="only compare FILE (Gradle dependencies output) with the committed tree")
    args = ap.parse_args(argv)
    if args.android_tree:
        try:
            return compare_android_tree(root, Path(args.android_tree))
        except (NoticeError, OSError, ValueError) as e:
            print(f"error: {e}", file=sys.stderr)
            return 2
    try:
        content = render(root)
    except (NoticeError, OSError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    out = root / OUT_NAME
    if args.check:
        current = out.read_text(encoding="utf-8") if out.exists() else ""
        if current != content:
            print(f"{OUT_NAME} is stale: run python3 scripts/generate_notices.py", file=sys.stderr)
            return 1
        print(f"{OUT_NAME} is current")
    else:
        out.write_text(content, encoding="utf-8")
        print(f"Wrote {out}")
    if args.texts:
        if not (root / "node_modules").is_dir():
            print("error: --texts needs node_modules (run npm ci first)", file=sys.stderr)
            return 2
        text, missing = collect_texts(root, npm_packages(root))
        Path(args.texts).write_text(text, encoding="utf-8")
        print(f"Wrote {args.texts} ({len(missing)} packages without a licence file)")
        for m in missing:
            print(f"  no licence file: {m}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

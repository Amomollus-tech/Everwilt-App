# Release checklist

- [x] Resolve and commit lockfile; verify Expo dependency alignment. (lockfile from CI run on cf3697a; expo-doctor 18/18)
- [x] CI: unit tests, TypeScript, Expo doctor, Android JS export.
- [x] Compile native Android app and review build permissions. (assembleRelease in CI; unused storage/overlay/vibrate permissions blocked and enforced in CI)
- [ ] Install preview APK on Android, cold-start and relaunch; verify preference persistence and safe-area/accessibility.
- [ ] Test upgrade, migration failure, backup/restore; verify data protection before supporting sensitive records.
- [ ] Review independent code review and unresolved findings.
- [ ] Owner approves release and retains signing keys.

For an authorized preview, configure EAS project under the owner's account and run `eas build --platform android --profile preview`. The profile requests an internal APK. EAS project/account/signing and any costs require approval; no credentials in Git. Alternatively build locally from generated native Android project. CI produces a preview APK signed with the Android debug key (not owner signing material). It is for owner sideload testing only; production signing stays with the owner and outside Git/CI logs.

Known accepted risk (Dec 2026): `npm audit` reports moderate/high advisories in build tooling pulled in by Expo/React Native (glob, image-size, postcss, tar). They are not part of the app's runtime bundle. Do not `npm audit fix --force`; take fixes through Expo SDK patch updates.

## Owner test builds

At the owner's request (2026-12-17), pushing to the `app/preview` branch publishes a **prerelease** in this private repo with the debug-signed APK attached, only after unit tests, typecheck, doctor, native build and the emulator suite pass. These are test builds for the owner's own phone, not releases. Production signing and real releases remain owner-only.

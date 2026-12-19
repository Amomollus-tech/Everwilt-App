# Release checklist

- [ ] Resolve and commit lockfile; verify Expo dependency alignment.
- [ ] CI: unit tests, TypeScript, Expo doctor, Android JS export.
- [ ] Compile native Android app and review build permissions.
- [ ] Install preview APK on Android, cold-start and relaunch; verify preference persistence and safe-area/accessibility.
- [ ] Test upgrade, migration failure, backup/restore; verify data protection before supporting sensitive records.
- [ ] Review independent code review and unresolved findings.
- [ ] Owner approves release and retains signing keys.

For an authorized preview, configure EAS project under the owner's account and run `eas build --platform android --profile preview`. The profile requests an internal APK. EAS project/account/signing and any costs require approval; no credentials in Git. Alternatively build locally from generated native Android project. No APK currently claimed; JS bundle is not a native build.

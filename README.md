# Everwilt App

Private Android-first, offline-first personal dashboard and reference companion. The separate [Everwilt canon repository](https://github.com/Amomollus-tech/Everwilt-) remains authoritative for its own documents.

## Status

APP01/02 foundation preview. CI compiles a debug-key-signed arm64 release APK for internal testing; it has not yet been installed or tested on a device, and it is not a distributable release. The interface uses neutral demonstration data and stores presentation settings only. No external connections, sensitive campaign data, automatic rewards, or live integrations.

## Development

Node 22 and npm; Expo SDK 54 (expo 54.0.38, React Native 0.81.5). The lockfile is committed: use `npm ci`, then `npm test`, `npm run typecheck`, `npm run doctor` and `npm run android` with an Android device/emulator. `npm run bundle:android` checks JS bundling only.

Storage tests run real SQLite through Node's built-in `node:sqlite` against the same schema/migration code the app uses (`src/schema.ts`, `src/preferencesStore.ts`); only the thin expo-sqlite adapter (`src/storage.ts`) is device-only.

CI (push to `main` or `app/**`): install, unit/storage tests, typecheck, expo-doctor, Android JS export, then a native `assembleRelease` (arm64-v8a + x86_64) that reports SDK levels, permissions and signer and uploads `everwilt-preview-apk` (7 days), then an Android 14 emulator run of `scripts/emulator_smoke.py` (plaintext→encrypted upgrade, fresh-install migration, persistence across force-stop, back button, encrypted backup to Documents and restore including a wrong-passphrase attempt, screenshots). Owner phone checks: [docs/DEVICE_TEST.md](docs/DEVICE_TEST.md). The APK is signed with the auto-generated Android debug key: fine for sideloading on the owner's own device, not for distribution.

- [Engineering charter](AGENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Agent work plan](docs/WORK_PLAN.md)
- [Release gates](docs/RELEASE.md)

The owner controls repository access, release credentials and distribution. No real records or tokens belong in Git.

## Artwork and visual design

[Browse the Everwilt artwork gallery](artwork/README.md) — manuscript masters, navigation emblems, Wiltglass, grimoire, interface art, animation assets and archived concepts. Approved art is maintained independently of application integration.

## Data protection (APP05)

- Working database: SQLCipher, 256-bit random key held by Android Keystore via expo-secure-store. The app refuses to run if the file is readable without the key.
- Backups: `.everwiltbackup` files, Argon2id + XChaCha20-Poly1305 (`@noble`), format in `src/backupFormat.ts`. The passphrase is owner-managed with no reset (`docs/DECISIONS.md`). Restore replaces data all-or-nothing, and also works when the current data can't be opened: the old files and key are moved aside, never deleted.

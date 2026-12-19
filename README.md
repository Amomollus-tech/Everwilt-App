# Everwilt App

Private Android-first, offline-first personal dashboard and reference companion. The separate [Everwilt canon repository](https://github.com/Amomollus-tech/Everwilt-) remains authoritative for its own documents.

## Status

APP01/02 foundation preview; not a verified installable release. The interface uses neutral demonstration data and stores presentation settings only. No external connections, sensitive campaign data, automatic rewards, or live integrations.

## Development

Node 22 and npm; Expo SDK 54 baseline (compatibility to be checked in CI). Run `npm install`, `npm test`, `npm run typecheck`, `npm run doctor` and `npm run android` with an Android device/emulator. Commit the resolved lockfile after compatibility verification; subsequent CI should use npm ci. `npm run bundle:android` checks JS bundling, not installation. The first native build and device test are explicit release gates.

- [Engineering charter](AGENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Agent work plan](docs/WORK_PLAN.md)
- [Release gates](docs/RELEASE.md)

The owner controls repository access, release credentials and distribution. No real records or tokens belong in Git.

# APP01 — Architecture decision

Status: owner-approved stack direction, initial implementation pending verification.

- Android-only React Native + Expo + TypeScript. Stable SDK 54 baseline chosen for a conservative first scaffold; evaluate updates after dependency compatibility and Android build checks.
- Separate private application repo; canon stays separate. No direct imports of private campaign records. Neutral demo fixtures only.
- UI: dark botanical palette, readable cards, accessible navigation, configurable visibility and order. No desktop/web target.
- Storage: SQLite, versioned schema. First schema holds only non-sensitive display preferences. No mandatory account/server. Encryption, key management and restore tests required before any sensitive information is supported.
- Separation: pure preference model, SQLite adapter, UI. Future calendar/reference data in independent modules with validated input and transaction-safe migrations.
- External adapters: Todoist read-only selected projects first; Health Connect/wearable feasibility after permission review; AI read-only explicitly selected non-sensitive summaries. Each adapter disabled by default; credentials protected separately. No direct Fitbit coach integration assumption.
- Release: CI tests/typecheck/doctor/Android bundle; lockfile, native compilation, signed preview APK and device verification before distribution. EAS profile is prepared but account/project/signing not configured. No mandatory EAS subscription; local builds are an alternative.
- Scope: generic personal dashboard and local preferences, not a live gameplay engine or sensitive reward system.

References: https://docs.expo.dev/versions/v54.0.0/ ; https://docs.expo.dev/versions/latest/sdk/sqlite/ ; https://docs.expo.dev/build-reference/apk/

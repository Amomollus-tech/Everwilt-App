# Owner decisions

Decisions the owner made explicitly. Agents implement them; they do not reopen them without a new owner decision.

| Date | Decision | Source |
|---|---|---|
| 2026-12-17 | Claude leads implementation; Grok QA; ChatGPT architecture/design spec | PR #1 handoff |
| 2026-12-17 | Agents post answers directly on PR #1 (relay text only if they cannot post) | Owner via Claude |
| 2026-12-17 | APP05 app lock: **optional**, owner-enabled, off by default | C2 decision 1 |
| 2026-12-17 | APP05 backup passphrase: **owner-managed, no reset service**. A forgotten passphrase means that backup cannot be opened | C2 decision 2 |
| 2026-12-17 | APP05 backup reminder: **optional weekly**, configurable and dismissible | C2 decision 3 |

## D-R5-1 Crash-safe recovery restore (review R5 #1)

Recovery restore (data that can't be opened) runs as resumable steps recorded in
`everwilt.recovery.json` beside the database: marker → key value copied to a
recovery name (read back) → files moved one by one → active key reference removed.
Nothing is deleted. While the marker exists, normal startup refuses to open or
create data and offers "Restore from backup" to finish. A fresh database left by
an interrupted attempt is moved aside as `partial-<id>-<n>` before retrying. The
marker is cleared only after the restored data verifies by full-data digest.
Marker writes use temp-write, read-back, then rename. Residual risk: Expo's file
API doesn't expose fsync, so a power cut (not an app crash) right after a write
could lose the latest marker update; the steps are written so that replaying
from the previous marker is still safe. Logic lives in `src/recovery.ts` with
fault injection at every mutating step (`tests/recovery.test.ts`).

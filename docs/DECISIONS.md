# Owner decisions

Decisions the owner made explicitly. Agents implement them; they do not reopen them without a new owner decision.

| Date | Decision | Source |
|---|---|---|
| 2026-12-17 | Claude leads implementation; Grok QA; ChatGPT architecture/design spec | PR #1 handoff |
| 2026-12-17 | Agents post answers directly on PR #1 (relay text only if they cannot post) | Owner via Claude |
| 2026-12-17 | APP05 app lock: **optional**, owner-enabled, off by default | C2 decision 1 |
| 2026-12-17 | APP05 backup passphrase: **owner-managed, no reset service**. A forgotten passphrase means that backup cannot be opened | C2 decision 2 |
| 2026-12-17 | APP05 backup reminder: **optional weekly**, configurable and dismissible | C2 decision 3 |

# Work plan and agent handoff

The owner requests minimal coordination burden. Work from one integration PR until a coherent preview is ready; use independent feature branches/PRs when agents are available. No claim of autonomous work outside an actual execution session.

| ID | Scope | Acceptance |
|---|---|---|
| APP01 | Architecture | Review architecture and dependency baseline |
| APP02 | Foundation | Install, lockfile, typecheck, tests, Android bundle and native compile — CI-verified Dec 2026; device install pending |
| APP03 | Visual identity | Accessible Android navigation, dark theme, icon assets |
| APP04 | Dashboard | Edit visibility/order, save and reload, error recovery |
| APP05 | Local data/admin | Safe migrations, neutral reference CRUD, export/restore and encryption verification |
| APP06 | Calendar | Local agenda/month, edit events, timezone and recurrence tests |
| APP07 | Statistics | Neutral charts, missing values distinct from zero |
| APP08 | Todoist | Permission-gated read-only adapter, fixture tests, no automatic connection |
| APP09 | Wearables | Verify supported data routes; mock adapter before access |
| APP10 | AI | Opt-in read-only proposals, no sensitive data transmission |
| APP11 | Release | Build, regression, privacy, recovery, device smoke test and owner approval |

## Handoff for Claude or Grok

Read AGENTS.md, README and docs. Review the exact foundation branch commit, do not assume CI has passed. Independently verify dependency versions, install and run typecheck, tests, Expo doctor, Android bundle and native build if available. Report exact commands/results. Prefer concrete fixes in isolated branches; no conflicting edits to shared branch. Use synthetic non-sensitive fixtures only. Review accessibility, offline operation, settings persistence, migration/error recovery, dependency supply chain and release gates. Propose next scoped module, implement and add tests if authorized and tool access permits. Record findings in the PR conversation; distinguish observed evidence from assumptions. No direct provider sign-in, no secrets, no merge/release. No automatic agent calls are configured.

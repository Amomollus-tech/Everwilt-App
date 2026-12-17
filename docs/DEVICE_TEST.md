# Owner device smoke test

Adapted from Grok's G2 proposal (PR #1, round 1). Run on your own Android phone with the latest CI APK. Synthetic data only; don't enter anything real.

**Get the APK:** GitHub → Actions → newest green "Android preview checks" run on the branch under test → artifact `everwilt-preview-apk` → unzip → `app-release.apk`. Debug-key signed: sideload only. Allow "install unknown apps" for the browser or file manager you open it with.

The CI emulator job (`scripts/emulator_smoke.py`) already automates steps 2–4 and 7 on an emulator. This checklist covers what an emulator can't: your real phone, your font size, TalkBack, and real storage.

| # | Action | Expected | Pass/Fail |
|---|---|---|---|
| 1 | Install the APK | Installs with no permission prompts | ☐ |
| 2 | Open the app | Dashboard tab selected (gold bar); Agenda, Reference library, Overview cards; "Demonstration data only" | ☐ |
| 3 | Tap Calendar, then Library | Each says it isn't built yet | ☐ |
| 4 | Settings → Hide Agenda, Move Overview up | Changes apply immediately; Dashboard reflects them | ☐ |
| 5 | Swipe the app away (or Settings → Apps → Force stop), reopen | Layout from step 4 is still there | ☐ |
| 6 | Restart the phone, reopen | Layout still there | ☐ |
| 7 | From Settings press Back | Goes to Dashboard; Back again closes the app | ☐ |
| 8 | Airplane mode on, reopen, change a setting | Works fully offline | ☐ |
| 9 | Phone font size to largest, reopen | Text not cut off; tab labels readable; buttons still tappable | ☐ |
| 10 | TalkBack on, Settings | Buttons read with widget names, e.g. "Hide Agenda, button"; tabs read as selected/not selected | ☐ |
| 11 | Settings → Restore default layout | All three cards back, default order | ☐ |
| 12 | Uninstall | Removes cleanly | ☐ |

If you see "Your saved dashboard layout could not be read", use **Reset layout**; nothing resets on its own. Report the step number, what you saw, and a screenshot if you can.

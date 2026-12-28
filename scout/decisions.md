# Decision history

Every triage decision on a scout proposal, newest last. The scout reads this before each run (see [run.md](run.md)) and cites an entry when it brings an idea back.

One line per decision, appended by the session where the owner decided (see [README.md → Recording a decision](README.md#recording-a-decision)):

```
- <YYYY-MM-DD> · <proposal id> · <issue #n or "draft"> · <status> · <title> — <owner's one-line reason>
```

`status` is approved, rejected, parked, prototyped, promoted or expired. A later line for the same id supersedes an earlier one. The reason is the owner's own words, shortened only if the owner agrees.

## Log

- 2026-11-21 · workout-2026-11-21-1 · draft · rejected · GZCLP works out today's weight and stage for you — "I can do this manually and prefer it that way."
- 2026-11-21 · workout-2026-11-21-2 · #55 · approved · Show which plates to load for the weight you're about to lift — "Approve for demo."
- 2026-11-21 · workout-2026-11-21-2 · #55 · prototyped · Show which plates to load for the weight you're about to lift — "Approve for demo." (prototype #57; the demo was sent to the owner in the session)
- 2026-11-21 · workout-2026-11-21-2 · #55 · prototyped · Show which plates to load for the weight you're about to lift — "Iterate: settings for the available plates configured globally." (round 2 on prototype #57)
- 2026-11-28 · workout-2026-11-28-1 · draft · parked · Fix a mistyped set after you've finished the workout — no reason given
- 2026-11-28 · workout-2026-11-28-2 · #74 · approved · One page per exercise: every session's sets and notes for that lift — "promising"
- 2026-12-07 · workout-2026-11-21-2 · #55 · expired · Show which plates to load for the weight you're about to lift — prototype preview expired with no decision (the preview was removed on 2026-11-25; prototype #57 was closed by the cleanup job)
- 2026-12-27 · workout-2026-12-27-1 · draft · rejected · Tell you when a set is a new best — "W1 is vanity, not interesting."
- 2026-12-27 · workout-2026-12-27-2 · draft · rejected · Log a workout you did on an earlier day — "V1, W2, W3 might be useful in future."
- 2026-12-27 · workout-2026-12-27-3 · draft · rejected · Weekly sets per muscle, across all your programs — "V1, W2, W3 might be useful in future."

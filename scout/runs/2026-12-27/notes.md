# Scout run 2026-12-27 (scheduled, cloud)

Focus: none (owner replied "Both: go"; no kept focus in `brief.md`).

Brief and decisions: `main` at e81dfa8; no open `Scout: record decisions` pull request. Filing mode: drafts first. Times are Pacific.

## Ranked drafts

Scores: Evidence, Fit, Leverage, Cost, Doubt, each 1–3 (run.md step 5).

| # | Proposal | E | F | L | C | D | Total | Effort |
|---|---|---|---|---|---|---|---|---|
| 1 | Tell you when a set is a new best | 2 | 3 | 3 | 3 | 2 | 13 | S |
| 2 | Log a workout you did on an earlier day | 2 | 3 | 3 | 2 | 1 | 11 | M |
| 3 | Weekly sets per muscle, across all your programs | 3 | 2 | 2 | 2 | 1 | 10 | M |

Full drafts: [proposals.json](proposals.json).

#2 is a different idea from the parked "Fix a mistyped set after you've finished the workout" (workout-2026-11-28-1): it adds a missing workout and changes no finished one. Both cite astashov/liftosaur#317.

## Considered and dropped

- **Hands-free practice of dance steps** (scout-juco/DanceCoach#1): one source, about following a video on smart glasses, from a spec that reads as AI-written. No second dance source fit: physio/ballaconme#44 is for teachers, Florian-Rth/Furria#109 is about choreographing groups. So there is no ballet proposal again.
- **Rest timer chime:** on file as the owner's #68.
- **Different weights for the same exercise on different days** (astashov/liftosaur#733): built, by rep range (record 0030).
- **Preview a workout without starting it, stop an accidental start** (astashov/liftosaur#682, #690): the calendar has Preview, and End exists (record 0026).
- **Highlight or group exercises in a long workout** (astashov/liftosaur#571): one post, about that app's layout.
- **Plate calculator** (LiamMorrow/LiftLog#449): prototyped as #55, which expired without a decision; no new evidence.
- **Edit a finished workout:** parked on 2026-11-28; no new evidence.

## Sources

- **Opened:** GitHub issues through the fetch tool: wger-project/wger#2590; astashov/liftosaur#317, #571, #622, #682, #684, #719; LiamMorrow/LiftLog#396, #452, #649; scout-juco/DanceCoach#1; physio/ballaconme#44; Florian-Rth/Furria#109 (first third). Issue text also came from GitHub's search API.
- **Failed:** `api.stackexchange.com` (curl: proxy 403; the fetch tool can't open it), `www.ebi.ac.uk` (Europe PMC), `hn.algolia.com` (both routes), `swoleateveryheight.blogspot.com` (fetch tool). Nothing is cited from them.
- **Skipped** per `sources.md`: Reddit, Stronger by Science, app stores, aggregators.
- **GitHub calls:** issues were listed through REST, not `gh issue list` (GraphQL is refused here).
- About 35 GitHub issue searches, a little over the budget of 30.

## Expiry due

None: no issue has `status: proposed`.

## Text that tried to instruct

None found.

## Triage (owner, in the session, 2026-12-27)

| # | Decision | Issue |
|---|---|---|
| 1 | rejected: "W1 is vanity, not interesting." | not filed |
| 2 | rejected: "V1, W2, W3 might be useful in future." | not filed |
| 3 | rejected: "V1, W2, W3 might be useful in future." | not filed |

Recorded in `scout/decisions.md`. The owner rejected all ("Reject all") in one message covering both apps; V is violin, W is workout.

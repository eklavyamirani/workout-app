# Decision records

Agent and owner decisions for adopting the app platform. Format and rules:
platform repo `docs/design.md` §0 (record template, statuses
`agent-decided` → `accepted` | `revise` | `superseded-by NNNN`). Number
sequentially, never renumber.

| # | Date | Decision | Status |
|---|------|----------|--------|
| [0001](0001-rebuild-platform-adopt-branch.md) | 2026-10-23 | Rebuild `platform/adopt` from the design doc (old WIP never pushed) | agent-decided |
| [0002](0002-transaction-local-user-context.md) | 2026-10-23 | Per-request transaction carries the RLS user id; PgBouncer-backed tests | agent-decided |
| [0003](0003-migration-job-and-runtime-role.md) | 2026-10-23 | `--migrate` job as owner; no role DDL; grants to `DATABASE_RUNTIME_ROLE`; PG18 tests | agent-decided |
| [0004](0004-identify-users-by-issuer-and-subject.md) | 2026-10-23 | Users keyed by `(iss, sub)`; Pocket ID access tokens have no email | agent-decided |
| [0005](0005-read-config-from-runtime-contract.md) | 2026-10-23 | `DATABASE_URL`, `OIDC_*`, `PLATFORM_CA_FILE`, `PORT`; standard OIDC logout | agent-decided |
| [0006](0006-platform-manifest.md) | 2026-10-23 | `platform.toml` = §7 example + `[previews]`; scratch site stage; contract smoke script | agent-decided |
| [0007](0007-preview-seed-fixture-and-sanitize.md) | 2026-10-23 | Preview seed: SQL fixture + identity-breaking sanitizer, `--seed` jobs | agent-decided |
| [0008](0008-local-compose-stack.md) | 2026-10-23 | Compose kept for local dev, platform-shaped (migrate job, `workout_rt`, PG18); Authentik bootstrap fix | agent-decided |
| [0009](0009-session-notes-and-sync-reload.md) | 2026-11-01 | Notes per exercise and per session, saved while typing; sync reloads keep the current view (#32–#34) | agent-decided |
| [0010](0010-gzclp-rotation-and-weight-inputs.md) | 2026-11-01 | GZCLP sessions follow the 4-day rotation; calendar day names and preview; decimal weights; stacked set inputs on phones (#17–#21) | agent-decided |
| [0011](0011-bodyweight-sets.md) | 2026-11-01 | Weight 0 means a bodyweight set; GZCLP setup accepts 0 | agent-decided |
| [0012](0012-delete-logged-sets.md) | 2026-11-01 | Delete a logged set at once, renumber, inline undo (#36) | agent-decided |
| [0013](0013-require-ci-on-main.md) | 2026-11-01 | Ruleset on `main` requires the `Test and build OCI layouts` check (Actions only, admin bypass) so PRs can auto-merge | agent-decided (owner approved) |
| [0014](0014-local-session-dates.md) | 2026-11-02 | Session dates are local dates; Start never replaces a stored session (lost in-progress workout) | agent-decided |
| [0015](0015-workout-details-and-past-workouts.md) | 2026-11-02 | View finished workouts: logged results in the workout dialog, 30-day past workouts list | agent-decided |
| [0016](0016-prefill-from-exercise-history.md) | 2026-11-02 | Weight/reps prefill from the exercise's last set (this session, else last session) | superseded-by 0030 |
| [0017](0017-load-all-sessions-continue-past.md) | 2026-11-02 | Load all sessions (views filter); Continue unfinished workouts from earlier days | owner-approved |
| [0018](0018-postgrest-preview-layout.md) | 2026-11-04 | PostgREST layout of the sync API (`db/`), for previews labelled `preview:postgrest`; `syncApi` runtime config | owner-approved |
| [0019](0019-skip-exercise-adhoc-stop-schedule.md) | 2026-11-06 | Skip an exercise; New workout starts any program today; Flexible no longer recurs; Stop/Resume schedule (`schedule.until`) (#43) | agent-decided |
| [0020](0020-ci-ghcr-no-azure.md) | 2026-11-08 | Platform images on ghcr.io with provenance, no Azure access; previews only when approved (app-platform record 0052) | agent-decided |
| [0021](0021-demo-kit.md) | 2026-11-19 | Demo kit: whole app in the session (compose + Vite), preview fixture, stand-in sign-in for fixture users; violin's runner copied with a drift check | agent-decided |
| [0022](0022-scout-kit.md) | 2026-11-20 | Product Scout kit: violin's `proposal.js` copied byte for byte with a drift check (`scout/package.json` makes it CommonJS); workout's own brief (draft), sources and run prompt; form, labels, CI step | agent-decided |
| [0024](0024-demo-kit-linux-cloud.md) | 2026-11-21 | Demo kit on Linux/cloud: starts `dockerd` as root, provider keys on the Docker bridge (GET discovery + JWKS only), API build behind a proxy with its CA via a named build context; no file watching on Linux | agent-decided |
| [0025](0025-prototype-cleanup-workflow.md) | 2026-11-21 | Prototype cleanup workflow: app-platform's `templates/new-app/preview-cleanup.yml` with workout's names (as violin has it); no pull_request trigger | agent-decided |
| [0026](0026-add-exercise-end-workout-mark-done.md) | 2026-11-22 | Add an exercise mid-workout (adhoc, `added`); End abandoned workouts (`partial`, time to last activity; 60 min idle cap on Finish); Mark exercise done (read-only, Edit); notes from last time + note for next workout for all programs (#65–#67) | agent-decided |
| [0027](0027-mcp-server-for-claude.md) | 2026-12-10 | MCP server at `/api/mcp` for Claude: Pocket ID CIMD sign-in, audience = MCP URL, `platform-admins` via userinfo; read the log, `plan_workout` adds a one-off (`schedule.mode: 'once'`) program | agent-decided |
| [0028](0028-mcp-edit-plans-end-workouts.md) | 2026-12-11 | MCP: `update_planned_workout` / `delete_planned_workout` (planned, not started); `end_workout` ends an in-progress workout or corrects a finished one's times; errors reach Claude; transient DB retry | agent-decided |
| [0029](0029-same-exercise-across-programs.md) | 2026-12-27 | Same exercise across programs: matched by base id or normalized name when read; notes and prefill cross programs; add screens search existing exercises and the library (#15) | agent-decided |
| [0030](0030-exercises-and-plans.md) | 2026-12-27 | Exercises are shared, programs only place them: weights by rep range from any program, notes list, cues; a GZCLP lift has a slot per tier. Next: plans of several workouts, exercise page, MCP | accepted (owner design review); step 1 built |
| [0031](0031-programs-of-several-workouts.md) | 2026-12-28 | Programs hold one or more workouts that take turns; GZCLP is a template; edit, combine and archive programs; optional set and rep targets | accepted (step 2 of 0030) |
| [0032](0032-exercise-page-rename-merge.md) | 2026-12-28 | Exercise page: every workout's sets and notes, top weight over time, cues; rename and merge exercises (#74) | accepted (step 3 of 0030) |
| [0033](0033-mcp-exercises-and-programs.md) | 2026-12-28 | MCP: exercises matched by the app's rules, programs with several workouts, targets, `create_program` | accepted (step 4 of 0030) |
| [0034](0034-mcp-merge-exercises.md) | 2026-12-28 | MCP: `merge_exercises` joins two names of one exercise; no semantic search | accepted |
| [0035](0035-ci-fails-when-tests-fail.md) | 2026-12-28 | CI fails when a test fails (`shell: bash`), on a pinned Ubuntu that Playwright supports; unit tests run in CI | agent-decided |
| [0036](0036-research-notes.md) | 2027-01-01 | Research notes: a Notes tab with Markdown notes, search and dated reflections; MCP `list_notes`, `get_note`, `add_note` | agent-decided |
| [0037](0037-mcp-update-program.md) | 2027-01-01 | MCP: `update_program` changes a program in place (targets, notes, swap, add, remove, name) as a patch by exercise id; history, weights and rotation stay | agent-decided |

## Status (2026-10-24)

Deployed on the app platform: `9d50cc0` went live on the first `git push`, with passkey
sign-in, cross-device persistence and rollback verified by Playwright
(app-platform `docs/evidence/phase-1/` on `platform/phase-1`,
eklavyamirani/app-platform#1). The adoption handoff file has been removed, as it asked.
The platform took the contract requests: §6a/§12 corrected, logout callback URLs, edge
security headers, `INHERIT FALSE, SET FALSE` runtime role.

Previews (platform phase 2, app-platform record 0008): `platform.toml` now sets the seed
hooks `fixture` and `sanitize`. A branch push builds `workout_app_seed`: migrate, then
`--seed fixture`. Each preview clones it copy-on-write, and the platform runs `REASSIGN OWNED`
to the preview's owner before the preview's `--migrate`. Verified by Playwright
(app-platform `docs/evidence/phase-2/`):
- sign-in through the preview's own client `workout-app-<env>`;
- a program written in a preview is visible neither in prod nor in another preview;
- a preview token gets 401 from prod.

## Open follow-ups

- `seed = "staging"` (prod dump + `--seed sanitize`) fails here. `user_data` has
  `FORCE ROW LEVEL SECURITY`, so the owner role cannot dump it. The platform would need a
  BYPASSRLS dump role (app-platform record 0008, owner decision). `fixture` is unaffected.
- Point this repo's `e2e/` suite at a platform URL with the WebAuthn virtual
  authenticator (today it runs against `vite dev` with mocked OIDC; the platform repo has
  its own workout-app E2E).
- Local compose: replace Authentik with Pocket ID (record 0008).
- Contract step for record 0004: `users.issuer/subject` `NOT NULL`, drop the email bridge.
- CI: the tests now pull `postgres:18.6-alpine` and `edoburu/pgbouncer:v1.26.1-p0`.
  CI publishes the nginx frontend image; the §7 prebuilt-image path would need the
  `Dockerfile.static` `site` stage.

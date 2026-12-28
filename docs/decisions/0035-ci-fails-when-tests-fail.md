# 0035 — CI fails when a test fails

- Date: 2026-12-28 · Status: agent-decided
- Affects: `.github/workflows/build-preview-images.yml`, `package.json`
- Reversibility: easy.

## Context
- The required check was green while every e2e test failed, on every PR looked at from #40 to #86.
- Playwright 1.56 has no browsers for Ubuntu 26.04, which `ubuntu-latest` now is. The install step failed, then
  all e2e tests, on Chromium and WebKit.
- Nothing showed it: each step is `command | tee log`, and GitHub's default shell is `bash -e` without
  `pipefail`, so the step takes `tee`'s exit code. A failed typecheck or API test would have passed too.
- The Vitest unit tests were in no workflow.

## Decision
- `defaults.run.shell: bash` for the workflow, which GitHub runs with `-o pipefail`.
- The test job runs on `ubuntu-24.04`, not `ubuntu-latest`.
- `npm run test:unit`, run after the typecheck.

## Alternatives
| Option | Pros | Cons |
|--------|------|------|
| **Chosen: pin the runner** | One line; the tests run with the Playwright they were written for | Must be moved by hand before GitHub retires the image |
| Upgrade Playwright | Newer browsers | Doesn't stop the next `ubuntu-latest` move; a larger change while no test result can be trusted |
| `set -o pipefail` in each step | Explicit | The next step added can forget it |

## Revisit if
- GitHub announces the end of `ubuntu-24.04`, or Playwright is upgraded.

## Review

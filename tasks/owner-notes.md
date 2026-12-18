# Owner notes

Scope: 01.* in tasks/, in support of the epic docs/epics/01-foundation.md and the vision described in VISION.md.
Branch: main

## Summary

All four tasks of epic 01 are done, each after one review round. Commits are local only.

- 01.1 Node tooling: done, 0dcc81d
- 01.2 Image skeleton: done, 39543f2
- 01.3 CI workflow: done, fbc9090
- 01.4 README and deployment: done, 906bfe2

Open items for the owner:

- **No git remote.** Nothing was pushed. Add the GitHub remote and push `main`.
- **Not verified until CI runs on GitHub:** the workflow run, GHCR login and push, the `gha` build cache, the metadata-action tags and labels, and that `ghcr.io/hendrikwhansen/posh-samba:edge` can be pulled with `docker compose up -d` as the README describes.
- **[open low] 01.3 F1:** the CI concurrency setting can cancel a pending run on `main`, so not every push gets a `sha-` tag (`edge` is unaffected). See `.github/workflows/ci.yml`.
- No assumptions, disagreements or rulings were recorded.

## Progress

| Task | Status | Commit | Review rounds |
|---|---|---|---|
| 01.1 | done | 0dcc81d | 1 |
| 01.2 | done | 39543f2 | 1 |
| 01.3 | done | fbc9090 | 1 |
| 01.4 | done | 906bfe2 | 1 |

## Orchestration

- [note] The repository has no git remote configured at the start of the run, so `git push` is expected to fail. Commits are made locally; pushing is left to the owner.

## Task 01.1

[note] Recorded, awaiting commit.

[note] Push failed (no remote configured); commit 0dcc81d is local.

## Task 01.2

[note] Recorded, awaiting commit.

## Task 01.3

[note] Verified locally: actionlint 1.7.12 reports no problems; npm ci, lint, typecheck and tests pass (8/8); both amd64 and arm64 builds and smoke tests pass.
[note] Not verifiable without a GitHub remote: the workflow run itself, the GHCR login and push, the `gha` build cache, and the metadata-action output (tags and labels).
[review] Review 1: build, tests, actionlint and both smoke tests pass; all acceptance criteria met. One low finding (F1: concurrency can cancel a pending run on main, so not every push gets a sha- tag; edge unaffected).
[open low] F1: concurrency can cancel a pending run on main, so not every push gets a sha- tag (.github/workflows/ci.yml)
[note] Recorded, awaiting commit.
- [note] Push failed: no git remote configured. Commit fbc9090 is local only (the task owner amended its first commit f1c940d to include this note).

## Task 01.4

[note] Verified locally: `docker compose config --quiet` exits 0 with `LAN_IP` set to an example address; lint, typecheck and unit tests pass (8/8). The compose stack was not started.
[note] Not verifiable: that `ghcr.io/hendrikwhansen/posh-samba:edge` exists or can be pulled (no remote, no published image, CI has not run), so `docker compose up -d` from the README is untested.
[review] Review 1: lint, typecheck, unit tests (8/8) and compose config pass; all acceptance criteria met. No findings.
[note] Recorded, awaiting commit.
- [note] 01.4: git push failed (no remote configured); commit stays local.

# 08 Publish the image — task overview

Source: `docs/epics/08-publish-image.md`, and the owner's words: "Keep it small: the only goal is a fixed version (v0.6.0) on GHCR that I can pull and test on my own Linux server. Everything else about v1.0 belongs to epic 10 and must not be planned here. Settled: release.yml gives the already tested sha-<commit> image the version tag, instead of building it again."
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [08.1](08.1-release-workflow.md) | Release workflow | – | A git tag `vX.Y.Z` gives the tested `sha-<commit>` image the tag `X.Y.Z` (D1), and the README says how to use a fixed version and how to release. |
| [08.2](08.2-release-v0.6.0.md) | Release v0.6.0 | 08.1 | The run pushes `v0.6.0` (D3), and the published image is pulled without logging in and passes the smoke test on both architectures. |

They are two tasks because GitHub runs the workflow file of the tagged commit. 08.1 must be on `main` and have passed CI before the tag is pushed.

What has been tried: actionlint finds nothing in the workflow, and its step that finds the tested image was run locally with the expected results. Not tried: the step that writes to GHCR, the workflow on GitHub, and the smoke test on the published image. 08.2 does those for the first time.

## Decisions

- D1: Build the image again for the version, or give the image `sha-<commit>` from `ci.yml` the version tag? → `release.yml` gives the already tested `sha-<commit>` image the version tag, instead of building it again.
- D2: How large is the scope? → Keep it small. The only goal is a fixed version (v0.6.0) on GHCR that the owner can pull and test on their own Linux server. Everything else about v1.0 belongs to epic 10 and is not planned here.
- D3: Who pushes the git tag `v0.6.0`, which publishes version 0.6.0 publicly: the unattended `/implement-tasks` run, or the owner? → The run pushes it. After 08.1 is pushed and CI has passed on that commit, 08.2 pushes `v0.6.0`, waits for the release, pulls the image without logging in and smoke-tests it on both architectures. The owner was told that the version is public at once and that a mistake means a new version number.

## Assumptions

The workflow:

- **The image still calls itself `edge`.** Its label `org.opencontainers.image.version` was set when `main` was built (`edge`, or `sha-<commit>` when `main` had moved on). Changing it would make another image than the tested one, so this follows from D1. The label `org.opencontainers.image.revision` shows the commit.
- **A tag that is pushed before CI is done fails; it does not wait.** The error says to run the job again when CI has passed. Waiting would need more code to tell "not done yet" from "failed".
- **`sha-<commit>` is the proof that CI passed**, because it is only pushed after all checks. The workflow does not ask GitHub as well. It checks the full commit and both architectures with the image's label, because the tag only has 7 characters.
- **A version that exists is always refused**, also when it is the same image. If GHCR cannot be asked, nothing is published.
- **Only tags of the form `vX.Y.Z`** start the workflow. Tags such as `v1.0.0-rc.1` do nothing.
- **The logic is in the workflow file**, without a script or a unit test of its own. It is short, actionlint checks it, and the step with the checks can be run locally.
- **GitHub Actions are used by major version**, as in `ci.yml`. Pinning them by commit is in epic 10.

The release:

- **The commit of 08.1 is released.** If CI fails on it, for example because of a new vulnerability, 08.2 stops without tagging, and the owner chooses the commit to release in the notes file. It runs a failed CI run again once if the error looks temporary.
- **If something goes wrong after the tag is pushed, the run stops.** It runs a failed release again once if the error looks temporary. It never moves or deletes the tag, and deletes nothing on GHCR.
- **The published image is smoke-tested once, in 08.2**, not in every release run. The workflow checks that the digest is that of the tested image.
- **`package.json` stays at `0.0.0`.** Nothing shows it.

For the owner:

- **Before the run**, commit the current changes (the epics renumbered, `VISION.md`, `ci.yml` and others) together with these task files. The tasks build on them.
- **`CLAUDE.md` is not changed by the tasks**, because a worker may not change it without the owner. When the epic is done, change "07 (hardening) and 09 (ease of use)" under "Status" to "07 (hardening), 08 (publish the image) and 09 (ease of use)", and add last in that paragraph: "Pushing a git tag `vX.Y.Z` gives the image that CI tested for that commit the tag `X.Y.Z`."

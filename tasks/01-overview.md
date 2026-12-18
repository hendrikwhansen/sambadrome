# 01 Foundation — task overview

Source: `docs/epics/01-foundation.md`
Context files: `VISION.md`, `CLAUDE.md`, `docs/epics/README.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [01.1](01.1-node-tooling.md) | Node project and tooling | – | `npm run lint`, `typecheck`, `test` and `test:integration` work, with Node pinned to major 26 through `.nvmrc` and `engines` and a unit test that keeps them in line; Claude Code's local files are git-ignored so lint does not trip over them. |
| [01.2](01.2-image-skeleton.md) | Image skeleton with s6-overlay and smbd | 01.1 | A multi-arch `alpine:3.25` image where s6-overlay (Alpine package) runs `smbd` with the static `[global]` `smb.conf`, with OCI labels, a smoke test, unit tests for the static files, `THIRD_PARTY_NOTICES.md`, D1–D3 recorded in VISION.md, CLAUDE.md and the epic, the new files in VISION.md's layout tree, and the shutdown follow-up in epic 07. |
| [01.3](01.3-ci-workflow.md) | CI workflow with multi-arch build and GHCR push | 01.1, 01.2 | `.github/workflows/ci.yml`: checks with Node from `.nvmrc`, build and smoke test for amd64 and arm64, and push of `edge` and `sha-<short>` to GHCR on `main` with explicitly set OCI labels. |
| [01.4](01.4-readme-and-deployment.md) | README, compose example and status update | 01.2, 01.3 | `README.md`, `compose.example.yaml` (`:edge`) and `.env.example`, the D4 notes in VISION.md and epic 08, and the status line and commands in CLAUDE.md. |

## Decisions

- D1: Should the container use s6-overlay to start and supervise `smbd` (and later the web UI), or should Node start and supervise `smbd` itself? → s6-overlay.
- D2: Should s6-overlay come from Alpine's own package (`apk add s6-overlay`), or be downloaded from the s6-overlay GitHub releases and checked against the published checksum? → Alpine package. Service scripts use `#!/bin/sh`; the epic text is updated accordingly (task 01.2).
- D3: How precisely should the Alpine base image be pinned? → Minor tag `alpine:3.25`, with `.nvmrc` set to Alpine's Node major (26), a matching `engines` field, CI reading `.nvmrc`, and a smoke test that fails on a different Node major in the image.
- D4: Which image tag should `compose.example.yaml` use until v1.0 exists? → `edge` until v1.0, with a comment to use `:1` once v1.0 is released; epic 08 switches it back; VISION.md's "Deployment" section gets a matching note (task 01.4).
- D5: Should the low findings F1–F6 in plan review 1 be fixed before the tasks are run? → Yes, fix all six: explicit OCI labels on the pushed image (01.3), `.claude/settings.local.json` and `.claude/launch.json` git-ignored (01.1), a status line in CLAUDE.md that does not claim CI has run (01.4), the shutdown observation settled and tracked in epic 07 (01.2), the new files in VISION.md's layout tree (01.2, 01.4), and per-platform `--load` builds in the README (01.4).

## Assumptions

- **TypeScript 7** (`typescript@^7.1.2`, the native port, now `latest` on npm) is used for `tsc --noEmit`. The `tsconfig.json` in 01.1 was verified with 7.1.2 and Node 26.
- **Biome excludes Markdown and YAML.** Biome 2.6 formats Markdown and YAML; in a prototype it rewrote VISION.md and every epic (padded tables, a blank line after the front matter). `biome.json` therefore only covers JSON and TypeScript (and later JavaScript and CSS). Docs and workflows are not auto-formatted.
- **Biome style:** 2 spaces, double quotes, line width 100, recommended rules, organize imports on, respects `.gitignore`. Pure style choice.
- **Claude Code's local files** (`.claude/settings.local.json`, `.claude/launch.json`) are added to `.gitignore` in 01.1, rather than excluded in `biome.json`, so they are kept out of git as well as out of Biome. Other files under `.claude/` stay trackable.
- **Extra npm script `format`** (`biome check --write .`) besides the four scripts the epic names, so workers can fix formatting with one command.
- **Dev dependencies** use caret ranges (`^7.1.2`, `^2.6.11`, `^26.6.12`) locked by `package-lock.json`. No runtime dependencies in this epic.
- **`package.json`:** `"name": "posh-samba"`, `"version": "0.0.0"`, `"private": true`, `"license": "MIT"`, `"type": "module"`, `"engines": { "node": ">=26 <27" }`.
- **`.nvmrc` holds the bare major `26`**, so nvm/fnm and `setup-node` pick the newest 26.x, matching what Alpine ships across 3.25 patch releases.
- **The unit test also checks the running Node major** against `.nvmrc`, so a developer on another Node major gets a clear test failure instead of subtle differences.
- **No Node code in the image yet.** The image installs only the `nodejs` package (no `npm`); `src/`, `package.json` and `node_modules` are not copied in. Epic 02 adds them with the first runtime dependency (zod).
- **`.dockerignore` is an allowlist** (`*`, `!Dockerfile`, `!rootfs`), so `.env`, `config/`, `shares/` and the like cannot reach the build context. Later epics add `!src` and the package files.
- **File modes are set in the Dockerfile** (`chmod 0644` for config files, `0755` for the run script), because a Windows checkout gives every copied file mode 0755 and does not keep the executable bit reliably.
- **`tzdata`** is installed so the `TZ` variable in the compose example takes effect.
- **`S6_BEHAVIOUR_IF_STAGE2_FAILS=2`** is set, so the container stops if a service or init step fails to start. It matters from epic 02, when `init-samba` exists.
- **`EXPOSE 445`**, no `VOLUME` instructions (volumes are defined in compose; epic 02 owns the data directories).
- **Static `smb.conf`** is exactly the `[global]` block from VISION.md. `shareowner` is not created in this epic; with no shares it is not used.
- **s6 user bundle in `user-bundles.d`:** the `smbd` service is added to the `user` bundle with `rootfs/etc/s6-overlay/user-bundles.d/user/contents.d/smbd`. Re-checking the prototype for F4 showed that the older location under `s6-rc.d/user/` makes s6-overlay 3.2.3.2 log a deprecation warning on every start; the smoke test therefore also fails on any `deprecated` line in the container log.
- **Shutdown (settled for F4 by re-running the prototype on Docker 29.10.1):** on `docker stop`, s6-rc stops `smbd` cleanly within about a second (`service smbd successfully stopped` in the log, no `smbd` process left), so `passdb.tdb` is not at risk from a killed `smbd`. The container exits about 3.6 seconds after the signal (s6-overlay's 3000 ms kill grace time). The exit code is 137 for a plain `docker stop` but 0 for `docker stop -t 10` and `docker kill -s TERM`; the earlier notes each saw only one of these cases. Epic 01 does not ask for a clean exit code, so no task fixes it; 01.2 adds a "Clean shutdown" scope bullet to epic 07 so the follow-up is tracked in a lasting document.
- **Smoke test** (`test/smoke-test.sh`, a POSIX shell script) checks that `smbd` runs, that PID 1 is `s6-svscan`, that `testparm -s` passes, the two OCI labels, the Node major, and that the container log has no `deprecated` line. It runs locally and in CI on both architectures (arm64 under QEMU). It goes slightly beyond the epic's list but makes the epic's "Done when" items checkable on every pull request. `npm run test:integration` stays empty, as the epic says.
- **CI triggers:** `pull_request` and `push` to branches (not tags; release tags belong to `release.yml` in epic 08). Same-repo pull requests therefore run twice (push and pull_request); accepted for simplicity. Runs on branches other than `main` cancel superseded runs. Each push to `main` gets its own concurrency group, so no run on `main` is cancelled and every push gets its `sha-` image; `edge` is only moved by a run whose commit is still the tip of `main`.
- **Push only from the real repo:** metadata, login and push run only for pushes to `main` when `github.repository == 'hendrikwhansen/posh-samba'`, so forks build and test without trying to push.
- **CI build layout:** each architecture is built with `load: true` and smoke-tested, and the multi-platform push on `main` reuses the per-architecture GitHub Actions cache (`type=gha`, scopes `amd64` and `arm64`).
- **Local multi-arch builds** in 01.2 and the README use the same per-platform `--load` form as CI, because a combined multi-platform build without `--push` only gives a usable local image with Docker's containerd image store.
- **Explicit OCI labels on the pushed image:** `docker/metadata-action` fills title, description, source and licenses from the GitHub repository's settings and these override the Dockerfile's `LABEL`s, so 01.3 sets all four in the action's `labels` input with the Dockerfile's values. The generated `revision`, `created`, `url` and `version` labels are kept.
- **`sha-<commit>`** uses the 7-character short SHA (the `docker/metadata-action` default).
- **Workflow permissions:** `contents: read` at the top; `packages: write` only on the image job. Actions are referenced by major tag; pinning by SHA and Dependabot come with epic 08.
- **`actionlint`** (Docker image `rhysd/actionlint:1.7.12`) is the local check for the workflow, since the GitHub repository does not exist yet and the workflow cannot run during the implementation run.
- **`THIRD_PARTY_NOTICES.md`** is created in 01.2 with Alpine base system, Samba, Node.js, s6-overlay with the skarnet suite, and tzdata, plus the `apk list --installed` command for the full list. Epic 08 completes it.
- **Document updates:** 01.2 updates the base image, process supervision and runtime rows in VISION.md's tech stack, removes the answered s6-overlay open question, updates the epic's Dockerfile bullets and "Questions to settle", adds the new files to VISION.md's layout tree, adds the "Clean shutdown" bullet to epic 07, and updates CLAUDE.md's tech stack line. 01.3 mentions the smoke test in the epic's CI bullet. 01.4 adds the `edge` note to VISION.md "Deployment", `README.md` and the Node config files to VISION.md's layout tree, a scope bullet and "Done when" item to epic 08, and the status line and a commands list to CLAUDE.md.
- **VISION.md "Repository layout"** gains `.dockerignore`, `rootfs/etc/samba/smb.conf`, the `user-bundles.d` folder and `test/smoke-test.sh` (01.2), and `README.md` plus one line for `.nvmrc`, `package.json`, `tsconfig.json` and `biome.json` (01.4). `package-lock.json` and `.gitignore` are left out of the tree on purpose, as obvious companions.
- **CLAUDE.md status** says epic 01 "is implemented", not "is done", because CI cannot run and no image is published until the owner's manual steps.
- **`compose.example.yaml`** otherwise matches VISION.md's "Deployment" block exactly, including the web UI port line `${LAN_IP}:8445:8080`, even though nothing listens on 8080 until epic 03.
- **`.env.example`** holds only `LAN_IP=192.168.1.10` with a comment.
- **README** stays short (status, links, development commands, image build and smoke test, Node version policy, CI, license). The user-facing quick start is epic 08.

## Not verifiable during the run

- "After a push to `main`, `ghcr.io/hendrikwhansen/posh-samba:edge` exists for both architectures" and "checks pass in CI" can only be confirmed after the owner's manual steps: create the GitHub repository `hendrikwhansen/posh-samba`, push, and make the GHCR package public after the first push.

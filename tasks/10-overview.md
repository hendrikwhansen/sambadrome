# 10 v1.0 release — task overview

Source: `docs/epics/10-v1-release.md`
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [10.1](10.1-build-once.md) | Build once, then test and publish | – | CI publishes the image that it tested, and only a job without outside code can write to GHCR. Actions are pinned by commit. |
| [10.2](10.2-attestations.md) | Provenance and SBOM | 10.1 | Every published image has signed provenance and an SBOM for each architecture. |
| [10.3](10.3-release-workflow.md) | Version tags and GitHub Release | 10.1 | A git tag gives all version tags and a GitHub Release with notes, and a half-finished release can be run again. |
| [10.4](10.4-daily-update.md) | Daily update | 10.2, 10.3 | Updates the packages in the image, tests and releases by itself, and scans the newest release every day. |
| [10.5](10.5-dependabot.md) | Dependabot | 10.1, 10.4 | Monthly pull requests for new major versions, Alpine, GitHub Actions and the development tools. |
| [10.6](10.6-try-on-github.md) | Try the workflows on GitHub | 10.2, 10.4, 10.5 | Dry runs on GitHub: changed, unchanged, a failing test, and the release workflow on v0.8.0. |
| [10.7](10.7-readme.md) | README for users | – | What it is, a screenshot, a quick start and what to expect come first. Development comes last. |
| [10.8](10.8-security-and-notices.md) | Security, licenses and project documents | 10.4, 10.5, 10.7 | `SECURITY.md`, checked license notices, and the daily update in `docs/security.md`, `CLAUDE.md` and VISION.md. |
| – | **The owner pushes `v1.0.0`** | 10.1–10.8 | Not a task. See "For the owner". |
| [10.9](10.9-switch-to-1.md) | Check v1.0.0 and switch to the tag 1 | 10.6, 10.7, 10.8, and the tag | The published version is checked. Then the compose examples and the README change from `:edge` to `:1`. |

Until v1.0.0 is out, every run of the daily update is a dry run, also the scheduled ones. It becomes real by itself when v1.0.0 exists. No task pushes a git tag.

10.9 is part of the same run of `/implement-tasks` only if v1.0.0 is already published. Otherwise it stops without changing anything, and is run again later.

## For the owner

**Before the run**

1. Commit your changes in `VISION.md` and in epics 07, 08 and 10 together with the task files, and push.
2. Run 10.1 to 10.8 first: `/implement-tasks 10.1 to 10.8 in tasks/, in support of docs/epics/10-v1-release.md and VISION.md`.
3. If 10.6 stops because a command was refused, it leaves the exact commands. Run them or allow them, and let the run go on. Do not release v1.0.0 before the tries have passed.

**On GitHub, before v1.0.0**

4. Settings, "Advanced Security": turn on **private vulnerability reporting**. `SECURITY.md` points to it.
5. Settings, "General", "Features": turn off **Wikis**.
6. On the front page of the repository, the gear at "About": add **topics**. Proposal: `samba`, `smb`, `docker`, `nas`, `homelab`, `self-hosted`, `file-server`, `time-machine`.
7. Your own notification settings, "Actions": e-mail for **failed workflows** is on. That is the only notice of a daily update that failed.
8. Dependabot can open its first pull requests as soon as 10.5 is on `main`. None of them has to be merged before v1.0.0.

**The release**

9. When 10.1 to 10.8 are on `main` and CI has passed on the last commit:

   ```sh
   git pull --ff-only
   git tag v1.0.0 <commit>
   git push origin v1.0.0
   ```

   If the release stops halfway, choose "Re-run failed jobs" on GitHub. If the workflow itself has a fault, correct it on `main` and start "Release" by hand with the tag `v1.0.0` and without "dry run". A new version number is not needed.
10. Run `git pull --ff-only`, and then `/implement-tasks` again for 10.9. From now on the daily update commits to `main`, so pull before you work there.

**Afterwards, by hand**

11. Follow only the README on a clean Linux machine: start it with the published image, complete the wizard and use a share. Tick the item in the epic.
12. Tick the items that only time can show: a real daily release, a day without one, and the first pull requests from Dependabot.
13. Your own server stays on 0.8.0 until you change it to `:1` or `:1.0.0`.

## Worth knowing

- **Expect about four or five versions a week.** With the packages of today and the 7-day rule, the npm packages alone would have changed on 69 of the last 114 days, and Alpine's come on top. That is what "released when something has changed" means. A server that updates `:1` automatically disconnects its SMB clients that often. If it is too much, the smallest change is to take npm updates once a week and Alpine updates every day.
- **A fix that is less than 7 days old** makes the daily run fail every day, and a push to `main` too (D3). To take it at once, update the package by hand. The daily update keeps it, but may then not update the other npm packages until it is 7 days old. Alpine packages are still updated.
- **If GitHub turns off the schedule**, because nothing at all happened for 60 days, turn it on again under "Actions", "Daily update".

## What was tried while planning

All locally, and everything was removed again. Nothing was pushed, started or published on GitHub.

- One build of both architectures to one archive, the smoke tests on both from it, and a copy to a local registry with the same digest.
- SBOMs for both architectures, and a scan of the archive with Grype.
- The reading steps of `release.yml` against GHCR, with v0.8.0, made-up tags and errors.
- The steps of the daily update that update and compare the packages, with a change and without one, and the comparison of two scans.
- What `npm update` does with versions that were taken by hand before they are 7 days old, and the step that handles it.
- That `git push --atomic` moves neither `main` nor the tag when `main` has moved on.
- `release/packages.ts` with its unit tests, Biome and the type check. actionlint on every version of the workflows, and the schema of `dependabot.yml`.

Not tried: anything that runs or writes on GitHub, the signing of attestations, and Dependabot. 10.6 does that.

## Decisions

- D1: Where does the daily update find out which packages the newest release has? → The released image. The update reads the lists from the newest published image, for both architectures. There is no package file on `main`. The history is in the GitHub Releases and in the commit that each daily release adds to `main` (empty when only Alpine packages changed), which also keeps the schedule running. (10.3, 10.4)
- D2: What did the owner's use of 0.8.0 find, and must any of it be fixed before v1.0.0? → Nothing to fix. v1.0.0 is what is on `main` now, plus this epic.
- D3: What happens when an npm package in the image has a serious vulnerability and the fix is less than 7 days old? → Fail every day, exactly as the epic says, with no extra code. Other updates are still released meanwhile. (10.4, 10.8)
- D4: Should the daily update also update the development tools? → No. The daily update only touches packages that are in the image. Dependabot collects the development tools in one pull request a month, like the GitHub Actions. "And for nothing else" about Dependabot in the epic is changed to include it. (10.4, 10.5)
- D5: May the unattended run try the new workflows on GitHub itself before v1.0.0? → Yes, the run does it. In task 10.6 it may push branches named `try-10.6-…`, start the daily update and the release workflow as dry runs (one with changes, one without, one with a failing test, and the release workflow on v0.8.0), and delete its own branches again. No version, `latest` or git tag may be made; a few public `sha-<commit>` images may be left. If a command is refused, it stops and leaves the owner the exact commands. (10.6)

The decisions under "Premises" and "Settled" in the epic apply as well.

## Assumptions

**Releases**

- **Attestations are made in `ci.yml`**, not in `release.yml` as the epic said, for every image that is published, `edge` too. Signing in the release would name the wrong run as the builder. They are kept at GitHub and not also pushed to GHCR.
- **A version that exists is accepted when it was built from the tag's commit**, so that a release can be run again. It is then finished with the same image, and never overwritten. If it was built from another commit, the release is refused.
- **A release must be on `main`**, which is now checked, because the daily update's branch publishes images too.
- **The highest version is found from the published tags**, not from git tags, so a git tag that never got an image does not disturb.
- **Two jobs can write to the repository, not one:** the one that commits, and the one that creates the GitHub Release, because GitHub has no smaller right for that than `contents: write`. The job in `update.yml` that calls `release.yml` must have the rights too, to pass them on. None of them runs npm packages or the scanner.
- **The labels** `created`, `version` and `url` that `docker/metadata-action` added to the image are gone. The image still has title, description, source, license and revision.

**The daily update**

- **It starts `ci.yml` on a branch of its own** and waits for it, so that the image and its provenance have the right commit, and so that a failure there fails the scheduled run, which is what sends the e-mail.
- **When `main` moves during the run**, the run fails and the next day's run takes over. Nothing is tried again by itself.
- **An unfinished release blocks the daily update** until it is finished. The next run tries to finish it, and fails every day until that works, so it cannot be overlooked. It is only looked for from 1.0.0.
- **A new vulnerability in an updated package** stops that day's release, with everything else in it, also when its fix is less than 7 days old. One that the newest release already has does not.
- **A fix that was taken early by hand is kept**, and released with the next daily update. npm never moves it back. When npm refuses to update anything because a package needs a version that is less than 7 days old, that day's run leaves the npm packages as they are on `main`, says so, and goes on with the Alpine packages. Any other error from npm stops the run.
- **Code that was merged without a change to the packages** waits for the next day that a package changes, or for a tag by hand. The epic compares packages only.
- **`edge` after a daily release** is moved by `release.yml`, because the push itself starts no CI.
- **The scan is of amd64 only**, as today. The packages are the same on arm64.
- **It runs at 03:23 UTC.** Any time that is not at the start of an hour would do.
- **It is on from 10.4**, as a dry run. Each night with changes then leaves one more public image `sha-<commit>`, besides those from 10.6.

**Dependabot**

- **Everything is monthly**, also major versions and Alpine, so a new Alpine version can wait up to a month for its pull request. npm can only have one interval.
- **New major versions of the development tools** are in the same monthly pull request as their other updates, except `@types/node`, which follows Node.js in the image.
- **The unit test of the `Dockerfile` no longer has the Alpine version written in it**, so that Dependabot's pull request for a new Alpine version can pass.

**Documents**

- **Which tag to choose** comes in 10.9 and not in 10.7, because the README must not tell anyone to use `:1` before it exists. The README in the git tag v1.0.0 therefore still says `edge`.
- **The quick start fetches the example files from `main`** with `curl`, so that nobody has to clone the repository.
- **The screenshot** is the page of a share in light mode, with made-up data from `npm run check:pages`.
- **`CLAUDE.md`** is changed by 10.8 and 10.9, because the epic says so.
- **There are no unit tests of the workflow files.** actionlint, the dry runs and the unit tests of `release/packages.ts` cover them.

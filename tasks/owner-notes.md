# Owner notes

The project was called posh-samba until after epic 06, and was then renamed to Sambadrome. The records of finished tasks here and in the task files keep the old name, also in commands and paths.

Scope (current run): 10.9 in tasks/ (10.1 to 10.8 were an earlier run), in support of docs/epics/10-v1-release.md and VISION.md.
Earlier runs: 01.* (docs/epics/01-foundation.md), 02.* (docs/epics/02-samba-engine-and-cli.md), 03.* (docs/epics/03-web-ui-and-authentication.md), 04.* (docs/epics/04-user-and-share-management.md), 05.* (docs/epics/05-status-and-audit-log.md), 06.* (docs/epics/06-network-discovery.md), 07.* (docs/epics/07-hardening.md), 08.* (docs/epics/08-publish-image.md), 09.* (docs/epics/09-ease-of-use.md), 11.* (docs/epics/11-time-machine.md), 12.* (docs/epics/12-storage-roots.md) and 13.* (docs/epics/13-flexible-shares.md), all done.
Branch: main

## Summary (epic 10, task 10.9)

- 10.9 Check v1.0.0 and switch to the tag 1: done, 4f0b4a6

v1.0.0 passed every check, and the compose examples and the documents now use `:1`. The review had no findings, and there were no disagreements or rulings.

Open items for the owner:

- **`CLAUDE.md` was changed:** its "Status" paragraph, as the plan asks for. Check that you agree with the text.
- **Assumption:** "from 0.8.0" about other storages was also removed in `docs/time-machine.md`, which the plan does not name.
- **Still open in epic 10, because only time can show it:** a daily update without changes, one that releases a version, the daily scan, the pull requests from Dependabot, and the schedule after 60 quiet days.
- **Check by hand:** the README on a clean Linux machine, up to a share in use.
- **Your own server** keeps its version until you change it to `:1` or `:1.0.0`.

## Summary (epic 10, tasks 10.1 to 10.8)

All eight tasks are done and pushed to `main`. v1.0.0 was released afterwards, and 10.9 was run after that (see above).

- 10.1 Build once, then test and publish: done, 2e18b17
- 10.2 Provenance and SBOM: done, 9544156
- 10.3 Version tags and GitHub Release: done, 84db16a
- 10.4 Daily update: done, bb38941
- 10.5 Dependabot: done, c817918
- 10.6 Try the workflows on GitHub: done, 9433d83
- 10.7 README for users: done, 7fa3b84
- 10.8 Security, licenses and project documents: done, dd297b9

Open items for the owner:

- **Before v1.0.0:** the settings on GitHub in "For the owner" in `10-overview.md`, private vulnerability reporting first, because `SECURITY.md` points to it. Tag a commit on which CI has passed.
- **Open low findings:** none. 10.2 F1, 10.5 F1 and 10.8 F1 were errors in the text of `README.md` and `THIRD_PARTY_NOTICES.md`, and were corrected after the run, at the owner's request.
- **Deviations from the plan:** the jobs that load an image with two architectures turn on Docker's containerd image store themselves (10.1, 10.3, 10.4), and the jobs in `release.yml` have `!cancelled()` in their `if` (10.4).
- **Not tried, because only a real release can:** the version tags, the GitHub Release, the commit and tag of the daily update, and `update.yml` calling `release.yml`. A push of the tag `v1.0.0` does not try the last two, so look at the first real daily release. The `!cancelled()` only matters when a daily run finishes a release that stopped halfway.
- **Checked after 10.8:** `gh attestation verify` works as `docs/security.md` says, for the provenance and the SBOMs, on `edge` and `sha-cf0eb2e`.
- **CI on `main`:** 2e18b17 (10.1) failed at the login to GHCR with a timeout, after all tests had passed, so it has no published image. The later commits use the same job, and it passed.
- **Left on GHCR:** the public image `sha-cf0eb2e` from 10.6.
- **Check by hand:** the README's quick start on a clean Linux machine. It was only tried on Docker Desktop, up to the setup page.
- There were no disagreements or rulings.

## Summary (epic 13)

All tasks are done. 13.8 and 13.9 were added after the first seven, at the owner's request. CI passed on the commits of 13.1 to 13.6 and 13.8. It failed on a new test of 13.10, and passed again with 13.11. Version 0.8.0 was published on 2026-12-25, at the owner's request.

- 13.1 Accept SMB 2.0.2: done, 5b1a496
- 13.2 Time Machine without a limit: done, b76c997
- 13.3 Turn Time Machine on and off on the command line: done, ac52cb4
- 13.4 Time Machine as a setting in the web UI: done, 7d5bc10
- 13.5 Name the backups when a share is deleted: done, 9cf5065
- 13.6 Guide and documents: done, c02b9ba
- 13.7 Prepare release v0.8.0: done, 937f5ce (superseded by 13.9)
- 13.8 Open low findings: done, f6bef4b
- 13.9 Prepare release v0.8.0 again: done, 2f4a69f
- 13.10 Older open low findings: done, 15568dd (after v0.8.0, so it is in the next version)
- 13.11 A test of the refused rename that works in CI: done, fc98434

Open items for the owner:

- **What runs as root was changed:** `smbctl` in 13.1, 13.2 and 13.10. The commit messages call it out.
- **Checks by hand:** a Mac and Windows on the same share (epic 13), and a server with two disks (epic 12). The owner has checked a real scanner that only knows SMB 2.0.2 with version 0.8.0, and it works.
- **Look at the design:** the new parts of the web UI and of `docs/design/mockups.html` from 13.2, 13.4 and 13.5 were not approved beforehand.
- **CLAUDE.md:** closed. Epics 11, 12 and 13 were added to "Status" after the run, when the owner asked for it in chat.
- **Low findings:** 13.2 F1 and 13.5 F1 were fixed in 13.6, and 13.3 F1, 13.4 F1 and 13.6 F1 in 13.8. The 13 older ones were closed in 13.10.
- **Assumptions:** see "Task 13.3", "Task 13.6" and "Task 13.8". There were no disagreements or rulings.

## Summary (epic 12)

All tasks but the release are done and pushed to `main`, and CI passed. They are not in a released version yet: v0.8.0 waits for epic 13.

- 12.1 Find the storages at startup: done, 5d0132e
- 12.2 `smbctl` with several storages: done, cb3becc
- 12.3 The storage in `config.json`: done, dc0fc04
- 12.4 Service layer and command line: done, 6468316
- 12.5 A disk that is not mounted: done, 5885edc
- 12.6 Choose the storage in the web UI: done, b1e3825
- 12.7 Dashboard and unavailable shares: done, 66e7f24
- 12.8 Guide and documents: done, e96f248
- 12.9 Release v0.8.0: superseded by the release task of epic 13

Open items for the owner:

- **What runs as root was changed:** `init-samba` in 12.1 and `smbctl` in 12.2.
- **The check by hand** on a Linux server with two disks is still to do, with v0.8.0.
- **Open low findings:** none. The seven (12.1 F1, 12.4 F1, 12.6 F1, 12.7 F1 and F2, 12.8 F1 and F2) were closed in 13.10, after v0.8.0.
- **Outside the repository:** a worker in 12.3 overwrote `%TEMP%\edit.py`, see "Task 12.3".

## Summary (delete a share's files, 04.10 to 04.12)

The owner asked for this before v1.0. All three tasks are done and pushed to `main`. They are not in a released version yet: v0.7.1 does not have them.

- 04.10 `share del <name> --delete-files`: done, bdeec6d
- 04.11 Delete the files in the web UI: done, 151aab9
- 04.12 Delete the files by default in the web UI, not on the command line: done, fba548e

Open items for the owner:

- **What runs as root was changed** in 04.10: `smbctl` got `share-setaside` and `share-purge`. The files are deleted as `shareowner`, and root renames the folder and removes it when it is empty.
- **Open low findings:** none. 04.10 F3, 04.11 F1 and 04.12 F2 were closed in 13.10, after v0.8.0.
- **Large folders:** the page in the web UI answers when the files are gone, so the browser waits. The deletion goes on if the browser gives up.

## Summary (epic 11)

All eight planned tasks of epic 11 are done and pushed to `main`, and versions 0.7.0 and 0.7.1 are public. The orchestrator added 11.9 and 11.10, because the owner asked for the open low findings to be fixed: 11.9 before v0.7.0, and 11.10 after it, released as v0.7.1.

- 11.1 Settings for Macs on every share: done, 9b2f975
- 11.2 Time Machine shares in config.json and smb.conf: done, db2aef8
- 11.3 Time Machine shares on the command line: done, 93c36f4
- 11.4 Warn when the limit cannot do its job: done, 3f5b47f
- 11.5 Time Machine shares in the web UI: done, 97fe26e
- 11.6 Announce Time Machine shares: done, b653e2e
- 11.7 Guide and documents: done, 5c84470
- 11.9 Open low findings: done, c6f98ea
- 11.8 Release v0.7.0: done, fa058a5 (the tag is on c6f98ea)
- 11.10 Announce two changes within the same second: done, d69d17a (released as v0.7.1)

Open items for the owner:

- **Open low findings of 11.10:** none. F1, F2 and F3 were closed in 13.10, after v0.8.0.
- **Check with a real Mac:** nothing has been tried with one. The list is in the epic, and `ghcr.io/hendrikwhansen/sambadrome:0.7.1` can be used for it. A version from before 0.7 does not start as long as `config.json` has a Time Machine share.
- **CLAUDE.md:** closed together with epics 12 and 13, and the epic's item about the guide and the documents is ticked.
- **Two changes within the same second (11.9 F1):** closed in 11.10, after v0.7.0. The fix is in v0.7.1; v0.7.0 does not have it. See "Task 11.10" for what remains when the file is removed and made again.
- **What runs as root was changed** in 11.1, 11.2, 11.6, 11.9 and 11.10 (`smbctl`). The commit messages call it out.
- **A local container was removed by accident (11.7):** `sambadrome` on the development machine, after a user `alice` was added to it. Its three named volumes are still there. See "Task 11.7".

## Summary (epic 08)

Both tasks of epic 08 are done and pushed to `main`, and version 0.6.0 is public.

- 08.1 Release workflow: done, 7ac16d1
- 08.2 Release v0.6.0: done, 8b59707

Open items for the owner:

- **Test on your own server:** `ghcr.io/hendrikwhansen/sambadrome:0.6.0` can be pulled without logging in. The digest and the links to the runs are under "Task 08.2".
- **CLAUDE.md (08.2 F1):** closed. The "Status" paragraph was updated after the run, when the owner approved it in chat.
- **Not tried on GitHub:** a release that is refused, because the commit has no tested image or the version exists. The step that finds the tested image was only run locally.

## Summary (epic 07)

All nine planned tasks of epic 07 are done and pushed to `main`. The orchestrator added 07.10, because the first image scan in CI failed, and 07.11 and 07.12, because the owner asked for them.

- 07.1 Replace sudo with a root service: done, 0a82f8a
- 07.2 Drop capabilities: done, 130bc8a
- 07.3 Clean shutdown: done, a831ddf
- 07.4 Health check: done, d01e071
- 07.5 Review the root scripts: done, 5f8afed (2 review rounds)
- 07.6 Difficult values in the code: done, fd2ec0a
- 07.7 Difficult values in the container: done, 2001ab0
- 07.8 Security checks in CI: done, 1a42eda
- 07.9 Threat model and documents: done, af71c10 (2 review rounds)
- 07.10 Upgrade the packages of the base image: done, 40394d4
- 07.11 Refuse anonymous SMB sessions: done, 3d7a088
- 07.12 Open low findings: done, ffeddb8

Open items for the owner:

- **Anonymous SMB sessions (07.9):** without a login, a client could list the user names and the visible shares, and see the details of a hidden share whose name it guessed, but not open a share. Closed in 07.11. What remains: a client without a login can still find out whether a share with a guessed name exists.
- **Check by hand (07.11):** Windows Explorer, macOS Finder and Linux file managers must still ask for a password and list the shares when `\\server` or `smb://server` is opened.
- **SMB passwords can be guessed without a limit (07.9, not fixed):** Samba never locks an account. See docs/security.md under "What remains".
- **Two spaces in a share path (07.5, not fixed):** Samba reads them as one, so a share for `a  b` serves the folder `a b`. Worth a task of its own.
- **Accepted risks:** read the list in docs/security.md.
- **What runs as root was changed** in 07.1 (the s6 service `smbctl` replaces `sudo`), 07.2 and 07.5 (`init-samba`), 07.4 (the health check script), and 07.5 and 07.11 (`smbctl`). The commit messages of 07.1, 07.2, 07.5 and 07.11 call it out.
- **CLAUDE.md** was changed in 07.9, after the owner approved the text in chat.
- **CI:** passed for every push except 1a42eda (07.8) and af71c10 (07.9). The scan of 1a42eda failed on busybox. It passes again from 40394d4 (run 51116623362), which published `edge` for both architectures. The two items in epic 07 that waited for a run on GitHub are ticked; no pull request has run yet, only pushes.
- The seven open low findings (07.1 F1, 07.4 F1, 07.6 F1 and F2, 07.7 F1 and F2, 07.10 F1) were closed in 07.12. The one that its review found, a sentence in VISION.md, was fixed by the orchestrator afterwards, without a review.

## Task 09.12

[note] 09.3 F1 needed no change: `git ls-files --eol src/views` shows `w/lf` for every template, and `.gitattributes` (`* text=auto eol=lf`) already enforces it, so no rule was added. Each new test was seen to fail with the thing it checks broken; for the Pico 404 that meant adding the file to `public/` and to the list in `src/routes/static.ts`, as only listed files are served.
[review 1] Build, lint, typecheck, unit tests (647 passed, 1 skipped), check:pages (50 pages, 35 forms), smoke test and integration tests (202 passed) pass. All acceptance criteria met, and the new tests were seen to fail in a copy. No findings.
[note] Recorded, awaiting commit.

## Summary (epic 09)

All twelve tasks of epic 09 are done and pushed to `main`; 09.12 fixed the open low findings of 09.1-09.11.

- 09.1 Share folder field: done, 6461fc3
- 09.2 Page check: done, c086f83
- 09.3 Stylesheet and login: done, d71cfe6
- 09.4 Bar and menu: done, 5c999ef
- 09.5 Dashboard: done, fa71563
- 09.6 Lists: done, 5529a85
- 09.7 Forms: done, b377794
- 09.8 Share page: done, 60f743c (2 review rounds)
- 09.9 User page: done, 3406ab7
- 09.10 Audit log: done, 0a6bddb (2 review rounds)
- 09.11 Remove Pico and docs: done, 7fa970e
- 09.12 Open low findings: done, a539e4e

Open items for the owner:

- **Not verified by eye:** the workers did not look at the screenshots from `check:pages`; the only visual check is that `check:pages` (also with `--mockup`) passes. Look at the pages in a browser.
- **CI:** settled. Every push of the run passed CI, up to 56a8599 after 09.12, and the item in epic 09 is ticked. The first push of the run (09.1) also pushed 214b0e9 and 390fc88, which were not on origin before.
- The nine open low findings (09.2 F1 and F2, 09.3 F1 and F2, 09.5 F1, 09.6 F1, 09.7 F1, 09.9 F1 and 09.11 F1) were fixed in 09.12.
- **Deviation:** 09.8 wraps the read-only note on the share page in a `div.text` so the tag stays inline (recorded in the task file), after a medium review finding.
- 09.10: after the fix in review round 2 (CSS and a class name) the worker did not rerun the integration tests and smoke test; review 2 reported build and tests passing.
- `smbctl` and the sudoers rule were not reported changed in this epic. No assumptions, disagreements or rulings were recorded.

## Summary (epic 06)

All seven tasks of epic 06 are done.

- 06.1 smb.conf LAN binding: done, b19bcd7
- 06.2 LAN address: done, 8a8855b
- 06.3 WS-Discovery: done, 8a77797
- 06.4 mDNS: done, 065a2ed
- 06.5 Dashboard line: done, a8ef577
- 06.6 Documentation: done, 1778fb6
- 06.7 Open low findings (the five left open in 06.1-06.6): done, 293c8d4

Open items for the owner:

- **Not verified:** that the server appears under "Network" in Windows and in Finder on macOS. The steps are in `tasks/06.6-documentation.md` under "Check by hand". They need a Linux host where TCP 445 is free. The item in epic 06 is unticked.
- **Git remote and CI:** settled. Pushed to GitHub after epic 06, and CI passed (see "Orchestration").
- **Scripts that run as root were changed:** `smbctl` in 06.1 and 06.7 (a stricter check of the LAN address) and `init-samba` in 06.2-06.4, and `stage2-hook` and the two discovery `run` scripts are new. The sudoers rule was not changed. ShellCheck has no findings on any of the five scripts.
- **Open low findings:** none. The five were fixed in 06.7.
- **Assumptions:** one in 06.4, about the executable bit on `discovery/avahi/run`. It was set in the commit, so nothing is left to do.
- No disagreements or rulings were recorded.
- Final check by the orchestrator on 01c14cd: lint, typecheck, unit tests (637 passed, 1 skipped on Windows), image build, smoke test and integration tests (201 passed) pass. Only these notes changed after it.

## Summary (epic 05)

All nine tasks of epic 05 are done.

- 05.1 Error messages: done, 1f3cbcb
- 05.2 Samba status: done, 8601a7d
- 05.3 Dashboard status: done, 9cec602
- 05.4 Audit log store: done, 47530ef
- 05.5 Audit changes: done, d5de0e4
- 05.6 Audit logins: done, bd7fcd7
- 05.7 Audit log page: done, f0fe773
- 05.8 End-to-end tests and docs: done, bb09a32
- 05.9 Open low findings (the eight left open in 05.1-05.7): done, e81d4b8

Open items for the owner:

- **Git remote and CI:** settled. Pushed to GitHub after epic 06, and CI passed (see "Orchestration").
- **Scripts that run as root were changed:** `smbctl` in 05.2 and `init-samba` in 05.4. The sudoers rule was not changed. ShellCheck has no findings on either script.
- **Assumptions:** the rotation test in 05.4 uses other sizes than the plan, and in 05.5 any start-up error in the CLI prints `error: <message>` with exit code 1. Details under the tasks below.
- **Open low findings:** none. The eight from 05.1-05.7 were fixed in 05.9, and the one from the review of 05.9 (a test comment) right after it.
- No disagreements or rulings were recorded.
- **Encryption on the dashboard:** a client that encrypts by its own choice is shown as `unknown` until its first request on the share, and then with its cipher (05.9).
- Final check by the orchestrator on e81d4b8: lint, typecheck, unit tests (581 passed, 1 skipped on Windows), image build, smoke test and integration tests (177 passed) pass. Only a test comment and these documents changed after it.

## Summary (epic 04)

All eight tasks of epic 04 are done.

- 04.1 Config revision: done, a8fad86
- 04.2 Service layer in the web UI: done, fdfdcdf
- 04.3 User list and create: done, ebdc1e6
- 04.4 User page: done, da3145f
- 04.5 Share list and create: done, 4cbe268
- 04.6 Share page: done, 6341f6e
- 04.7 Share access: done, cb8c601
- 04.8 End-to-end tests and docs: done, 20ade91
- 04.9 Open low findings (04.7 F1, aria-label of the access switch button): done, 852bdd8

Open items for the owner:

- **Git remote and CI:** settled. Pushed to GitHub after epic 06, and CI passed (see "Orchestration").
- **Not verified:** connecting from a Windows client, and checking the pages by hand in a real browser. The Windows item in epic 04 is unticked.
- `smbctl` and the sudoers rule were not changed in this epic.
- Every task passed review in one round. No assumptions, disagreements or rulings were recorded.
- Final state on 20ade91 as reported by 04.8: lint, typecheck, unit tests (438 passed, 1 skipped on Windows), image build, smoke test and integration tests (167 passed) pass.

## Summary (epic 03)

All ten tasks of epic 03 are done.

- 03.1 Web server: done, 623a52e
- 03.2 Page layout: done, ff6a43b
- 03.3 Admin store: done, 837d7c0
- 03.4 Login and sessions: done, dc2c3de
- 03.5 Rate limiting: done, 6e12099
- 03.6 Setup wizard: done, 1413296
- 03.7 Dashboard: done, f7e6253
- 03.8 Change password: done, 65a182d
- 03.9 Reset admin: done, 3d20e73
- 03.10 End-to-end tests and docs: done, 1adee64

Open items for the owner:

- **Git remote and CI:** settled. Pushed to GitHub after epic 06, and CI passed (see "Orchestration").
- **Not verified:** the pages have not been checked by hand in real browsers, and the reverse proxy example was only checked with `docker compose config`, not started.
- **Low finding in behaviour, fixed after the run:** 03.1 F1, requests rejected before routing (malformed request line, too large headers, missing Host) now get the security headers too, as does the 503 while the server closes (`src/security-headers.ts`). The second acceptance criterion of 03.1 is therefore met.
- **Low findings in tests, fixed after the run:** 03.1 F2, 03.4 F1, 03.6 F2, 03.7 F1 and 03.8 F1. Each test was checked by putting the fault back in the code. For 03.4 F1 the fix proposed in the task file was not enough: the first page after a login renews the cookie anyway, so the test now loads a page first.
- **Assumptions:** 03.10 (redirects use status 303, and the README gives `TZ` the default "none"). The others only concern test setup.
- `smbctl` and the sudoers rule were not changed in this epic.
- No disagreements or rulings.

## Summary (epic 02)

All ten tasks of epic 02 are done.

- 02.1 Config model and store: done, d755128
- 02.2 smb.conf renderer: done, 825bdf3
- 02.3 Startup from config: done, f3bf971
- 02.4 Integration test harness: done, 9a75f8c
- 02.5 smbctl users: done, 53b3d77
- 02.6 smbctl shares and status: done, a6931e0
- 02.7 Service layer, users: done, 92ee5e8
- 02.8 Service layer, shares: done, c4eae55
- 02.9 CLI: done, ffd808a
- 02.10 End-to-end tests and docs: done, fa344ac

Open items for the owner:

- **Git remote and CI:** settled. Pushed to GitHub after epic 06, and CI passed (see "Orchestration").
- **Not verified:** connecting from a real Windows or macOS client (only `smbclient` on Linux was used).
- **`smbctl` and sudoers were extended**, as planned: a sudoers rule lets the web user run `smbctl` as root, and `smbctl` gained commands for config, users, shares and status (tasks 02.3, 02.5 and 02.6).
- **Low findings in behaviour, fixed after the run:**
  - 02.3 F2: changing only the case of a user name in `config.json` by hand no longer stops the next restart. Samba cannot always find the old password under the new name ("alice" to "Alice"). It is then deleted, the log gives a warning, and the user needs a new password.
  - 02.4 note: `smbctl apply` fails at once if `/shares` does not exist, instead of looping forever.
  - 02.6 F3: folder names over 255 bytes give exit code 2, and nothing is created.
  - 02.7 F3: if `user-del` and its undo both fail, the error only says to restart the container.
- **Low findings in tests, fixed after the run:** 02.1 F1, 02.5 F1 and F2, 02.6 F2, 02.8 F1, 02.10 F1, F2 and F3.
- **Low findings in docs, fixed after the run:** 02.5 F3, 02.6 F4, 02.10 F4 (README: `chown -R` lacks `sudo`, restart after a manual edit not mentioned) and F5.
- **Assumptions:** 02.8 (a failing `share-mkdir` gives the raw `SmbctlError`), 02.9 (a folder named `-rf` must be given as `--path=-rf`), 02.10 (test setup, and which "Done when" items are ticked).
- No disagreements or rulings.

## Summary (epic 01)

All four tasks of epic 01 are done, each after one review round.

- 01.1 Node tooling: done, 0dcc81d
- 01.2 Image skeleton: done, 39543f2
- 01.3 CI workflow: done, fbc9090
- 01.4 README and deployment: done, 906bfe2

Open items for the owner:

- **Git remote and CI:** settled. Pushed to GitHub after epic 06, and CI passed (see "Orchestration").
- **CI on GitHub:** verified after epic 06: the workflow run, the GHCR login and push, and the tags `edge` and `sha-<commit>`. The image can be pulled without logging in. Following the README with `docker compose up -d` and the published image has not been tried.
- **01.3 F1 (fixed after the run):** the CI concurrency setting could cancel a pending run on `main`. Each push to `main` now has its own concurrency group, and `edge` is only moved when the commit is still the tip of `main`. Verified with actionlint only; not yet run on GitHub.
- No assumptions, disagreements or rulings were recorded.

## Task 12.9

- [note] Nothing was released. Auto mode denied the command that creates and pushes the tag, and no other way was tried. CI had passed on e96f248 (run 51476107663).
- [note] The owner then decided on 2026-12-24 that epic 13 also goes into v0.8.0. The release therefore moves to the release task of epic 13, and this task is superseded. The tag `v0.8.0` must not be put on e96f248.

## Progress

| Task | Status | Commit | Review rounds |
|---|---|---|---|
| 01.1 | done | 0dcc81d | 1 |
| 01.2 | done | 39543f2 | 1 |
| 01.3 | done | fbc9090 | 1 |
| 01.4 | done | 906bfe2 | 1 |
| 02.1 | done | d755128 | 1 |
| 02.2 | done | 825bdf3 | 1 |
| 02.3 | done | f3bf971 | 2 |
| 02.4 | done | 9a75f8c | 2 |
| 02.5 | done | 53b3d77 | 1 |
| 02.6 | done | a6931e0 | 1 |
| 02.7 | done | 92ee5e8 | 2 |
| 02.8 | done | c4eae55 | 1 |
| 02.9 | done | ffd808a | 2 |
| 02.10 | done | fa344ac | 1 |
| 03.1 | done | 623a52e | 1 |
| 03.2 | done | ff6a43b | 1 |
| 03.3 | done | 837d7c0 | 2 |
| 03.4 | done | dc2c3de | 1 |
| 03.5 | done | 6e12099 | 2 |
| 03.6 | done | 1413296 | 2 |
| 03.7 | done | f7e6253 | 1 |
| 03.8 | done | 65a182d | 1 |
| 03.9 | done | 3d20e73 | 1 |
| 03.10 | done | 1adee64 | 2 |
| 04.1 | done | a8fad86 | 1 |
| 04.2 | done | fdfdcdf | 1 |
| 04.3 | done | ebdc1e6 | 1 |
| 04.4 | done | da3145f | 1 |
| 04.5 | done | 4cbe268 | 1 |
| 04.6 | done | 6341f6e | 1 |
| 04.7 | done | cb8c601 | 1 |
| 04.8 | done | 20ade91 | 1 |
| 04.9 | done | 852bdd8 | 1 |
| 05.1 | done | 1f3cbcb | 1 |
| 05.2 | done | 8601a7d | 1 |
| 05.3 | done | 9cec602 | 2 |
| 05.4 | done | 47530ef | 2 |
| 05.5 | done | d5de0e4 | 1 |
| 05.6 | done | bd7fcd7 | 2 |
| 05.7 | done | f0fe773 | 1 |
| 05.8 | done | bb09a32 | 2 |
| 05.9 | done | e81d4b8 | 2 |
| 06.1 | done | b19bcd7 | 1 |
| 06.2 | done | 8a8855b | 1 |
| 06.3 | done | 8a77797 | 1 |
| 06.4 | done | 065a2ed | 1 |
| 06.5 | done | a8ef577 | 1 |
| 06.6 | done | 1778fb6 | 2 |
| 06.7 | done | 293c8d4 | 1 |
| 09.1 | done | 6461fc3 | 1 |
| 09.2 | done | c086f83 | 1 |
| 09.3 | done | d71cfe6 | 1 |
| 09.4 | done | 5c999ef | 1 |
| 09.5 | done | fa71563 | 1 |
| 09.6 | done | 5529a85 | 1 |
| 09.7 | done | b377794 | 1 |
| 09.8 | done | 60f743c | 2 |
| 09.9 | done | 3406ab7 | 1 |
| 09.10 | done | 0a6bddb | 2 |
| 09.11 | done | 7fa970e | 1 |
| 09.12 | done | a539e4e | 1 |
| 07.1 | done | 0a82f8a | 1 |
| 07.2 | done | 130bc8a | 1 |
| 07.3 | done | a831ddf | 1 |
| 07.4 | done | d01e071 | 1 |
| 07.5 | done | 5f8afed | 2 |
| 07.6 | done | fd2ec0a | 1 |
| 07.7 | done | 2001ab0 | 1 |
| 07.8 | done | 1a42eda | 1 |
| 07.9 | done | af71c10 | 2 |
| 07.10 | done | 40394d4 | 1 |
| 07.11 | done | 3d7a088 | 1 |
| 07.12 | done | ffeddb8 | 1 |
| 08.1 | done | 7ac16d1 | 1 |
| 08.2 | done | 8b59707 | 1 |
| 11.1 | done | 9b2f975 | 1 |
| 11.2 | done | db2aef8 | 1 |
| 11.3 | done | 93c36f4 | 1 |
| 11.4 | done | 3f5b47f | 1 |
| 11.5 | done | 97fe26e | 1 |
| 11.6 | done | b653e2e | 1 |
| 11.7 | done | 5c84470 | 1 |
| 11.8 | done | fa058a5 | 1 |
| 11.9 | done | c6f98ea | 1 |
| 11.10 | done | d69d17a | 1 |
| 04.10 | done | bdeec6d | 2 |
| 04.11 | done | 151aab9 | 1 |
| 04.12 | done | fba548e | 1 |
| 12.1 | done | 5d0132e | 1 |
| 12.2 | done | cb3becc | 1 |
| 12.3 | done | dc0fc04 | 2 |
| 12.4 | done | 6468316 | 1 |
| 12.5 | done | 5885edc | 1 |
| 12.6 | done | b1e3825 | 1 |
| 12.7 | done | 66e7f24 | 1 |
| 12.8 | done | e96f248 | 1 |
| 12.9 | superseded, not run | | |
| 13.1 | done | 5b1a496 | 1 |
| 13.2 | done | b76c997 | 1 |
| 13.3 | done | ac52cb4 | 1 |
| 13.4 | done | 7d5bc10 | 1 |
| 13.5 | done | 9cf5065 | 1 |
| 13.6 | done | c02b9ba | 1 |
| 13.7 | done | 937f5ce | 1 |
| 13.8 | done | f6bef4b | 1 |
| 13.9 | done | 2f4a69f | 1 |
| 13.10 | done | 15568dd | 1 |
| 13.11 | done | fc98434 | 1 |
| 10.1 | done | 2e18b17 | 2 |
| 10.2 | done | 9544156 | 1 |
| 10.3 | done | 84db16a | 2 |
| 10.4 | done | bb38941 | 2 |
| 10.5 | done | c817918 | 1 |
| 10.6 | done | 9433d83 | 1 |
| 10.7 | done | 7fa3b84 | 1 |
| 10.8 | done | dd297b9 | 1 |
| 10.9 | done | 4f0b4a6 | 1 |

## Orchestration

- [note] The repository has no git remote configured at the start of the run, so `git push` is expected to fail. Commits are made locally; pushing is left to the owner.

- [note] Epic 02 run: there is still no git remote, so commits stay local and pushing is left to the owner.

- [note] ShellCheck was not run in task 02.6 (the volume mount failed on Windows). The orchestrator ran it on `smbctl` from a6931e0 through stdin: no findings.
- [note] After the fixes in 02.7 the orchestrator rebuilt the image from 92ee5e8 and reran the integration tests: 107 passed.
- [note] The empty folder `rootfs/usr/local/bin/smbctl;S`, created during task 02.6, was removed after the run.

- [note] Epic 03 run: there is still no git remote, so commits stay local and pushing is left to the owner.
- [note] The orchestrator also built the image and ran the integration tests between tasks, from 6e12099 (after 03.5) and f7e6253 (after 03.7): 145 passed both times.
- [note] Final check by the orchestrator on 1adee64: lint, typecheck, unit tests (334 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass.

- [note] Epic 04 run: there is still no git remote, so commits stay local and pushing is left to the owner.

- [note] Epic 05 run: there is still no git remote, so commits stay local and pushing is left to the owner.
- [note] `smbctl` was extended in task 05.2 (8601a7d). ShellCheck was not run in the task; the orchestrator ran it on `smbctl` from that commit through stdin: no findings.
- [note] The orchestrator also ran ShellCheck (`-s sh`) on `init-samba`, changed in task 05.4 (47530ef): no findings.
- [note] The owner asked for the open low findings of epic 05 to be fixed. The orchestrator wrote them up as task 05.9, as was done with 04.9.

- [note] Epic 06 run: there is still no git remote, so commits stay local and pushing is left to the owner.
- [note] The owner asked for the open low findings of epic 06 to be fixed. The orchestrator wrote them up as task 06.7, as was done with 05.9.

- [note] Epic 09 run: the remote exists, so each task was pushed to `main`.
- [note] The owner asked for the open low findings of epic 09 to be fixed. The orchestrator wrote them up as task 09.12, as was done with 06.7.

- [note] Epic 07 run: the first push also pushes 54b0f7f (the plan for epic 07), which was not on origin before the run.
- [note] Task 07.1 left a stopped test container, `sd-071-check`, after a safety check refused one of the worker's commands. It is left for the owner to remove: `docker rm sd-071-check`.
- [note] CI passed for every push from 07.1 to 07.7. It failed for 07.8 (run 51107470959, commit 1a42eda): the first Grype scan found three high vulnerabilities with a fix in busybox, busybox-binsh and ssl_client 1.38.0-r9 (CVE-2026-124747, CVE-2026-38755, CVE-2026-38753; all fixed in 1.38.0-r13). The image was not built or published, so `edge` is still the image from 07.7. The orchestrator wrote the fix up as task 07.10.

- [note] Epic 11 run: the first push also pushes ceded07 (the plan for epic 11), which was not on origin before the run.
- [note] The owner asked for the open low findings of epic 11 to be fixed. The orchestrator wrote them up as task 11.9, as was done with 07.12. It runs before 11.8, which is paused.
- [note] After v0.7.0 the owner asked for F1 of 11.9 to be fixed. The orchestrator wrote it up as task 11.10.
- [note] After a test with a real Mac, the owner decided that a share's files can be deleted together with the share, before v1.0. This replaces the decision in epic 04. The orchestrator wrote it up as tasks 04.10 and 04.11.

- [note] Epic 12 run: the first push also pushes 477452b (the plan for epic 12), which was not on origin before the run.

- [note] After the rename, the repository was created as the public `hendrikwhansen/sambadrome` and `main` was pushed. The first CI run (run 50883159823, commit 214b0e9) passed: lint, typecheck, unit tests, image build and smoke test for both architectures, and integration tests on amd64. It published `ghcr.io/hendrikwhansen/sambadrome:edge` for `linux/amd64` and `linux/arm64`. Notes below about failed pushes are from before that.

## Task 01.1

[note] Recorded, awaiting commit.

[note] Push failed (no remote configured); commit 0dcc81d is local.

## Task 01.2

[note] Recorded, awaiting commit.

## Task 01.3

[note] Verified locally: actionlint 1.7.12 reports no problems; npm ci, lint, typecheck and tests pass (8/8); both amd64 and arm64 builds and smoke tests pass.
[note] Not verifiable without a GitHub remote: the workflow run itself, the GHCR login and push, the `gha` build cache, and the metadata-action output (tags and labels).
[review] Review 1: build, tests, actionlint and both smoke tests pass; all acceptance criteria met. One low finding (F1: concurrency can cancel a pending run on main, so not every push gets a sha- tag; edge unaffected).
[note] F1 fixed after the run: per-SHA concurrency group on main, and the edge tag is only enabled when the commit is still the tip of main (.github/workflows/ci.yml). actionlint passes; not run on GitHub yet.
[note] Recorded, awaiting commit.
- [note] Push failed: no git remote configured. Commit fbc9090 is local only (the task owner amended its first commit f1c940d to include this note).

## Task 01.4

[note] Verified locally: `docker compose config --quiet` exits 0 with `LAN_IP` set to an example address; lint, typecheck and unit tests pass (8/8). The compose stack was not started.
[note] Not verifiable: that `ghcr.io/hendrikwhansen/posh-samba:edge` exists or can be pulled (no remote, no published image, CI has not run), so `docker compose up -d` from the README is untested.
[review] Review 1: lint, typecheck, unit tests (8/8) and compose config pass; all acceptance criteria met. No findings.
[note] Recorded, awaiting commit.
- [note] 01.4: git push failed (no remote configured); commit stays local.

## Task 02.1

[review] Review 1: lint, typecheck and unit tests pass (26 passed, 1 skipped on Windows; the 0640 mode test passes in the Linux image); all acceptance criteria met. One low finding (F1: a redundant mkdir and a misleading name in store.test.ts).
[closed, fixed after the run] F1: redundant mkdir call and import, and the misleading constant name badBadPath (test/unit/config/store.test.ts)
[note] Recorded, awaiting commit.

## Task 02.2

[review] Review 1: lint, typecheck, unit tests (33 passed, 1 skipped on Windows), image build and smoke test pass; testparm accepts rendered example output; all acceptance criteria met. No findings.
[note] Recorded, awaiting commit.

## Task 02.3

[note] Implemented as planned, code blocks A-E used unchanged. Names `smbctl apply`, `smbctl sync-users` and the sudoers rule `/etc/sudoers.d/webui` must be called out in the commit message.
[note] Verified: lint, typecheck, unit tests pass; amd64 and arm64 builds and smoke tests pass; /data/config is 64000:1000 2750 and config.json 64000:1000 640; `sudo -n smbctl sync-users` exits 0 and `sudo -n id` fails; image has no npm and only zod in node_modules; a broken config.json exits with code 1 and is unchanged.
[note] The scripts were staged with `git add` and marked executable (`git update-index --chmod=+x`), as the plan says.
[review] Review 1: lint, typecheck, unit tests (41 passed, 1 skipped on Windows), amd64 and arm64 builds and smoke tests pass. F1 (medium): the unit test does not notice a line added at the end of the `[global]` section in `smbctl`. F2 (low): a user name changed only in case in `config.json` stops a plain restart.
[review] Review 2: lint, typecheck, unit tests (41 passed, 1 skipped on Windows), amd64 and arm64 builds and smoke tests pass; all acceptance criteria met. F1 is fixed (verified by changing each copy of the `[global]` section). F2 (low) is still open.
[closed, fixed after the run] F2: a user name changed only in case in `config.json` stops a plain restart with a misleading error, because `sync_users` creates accounts before removing old ones (rootfs/usr/local/bin/smbctl)
[note] Recorded, awaiting commit.

## Task 02.4

[note] Implemented with blocks A and B unchanged (harness.ts only gained a larger maxBuffer for the 1 MiB candidate). Integration tests: 38 passed against posh-samba:dev; no posh-samba-test- containers, volumes or networks left; actionlint clean.
[review] Review 1: build, lint, typecheck, unit tests, 38 integration tests and actionlint pass. F1 (medium): the tests for the 1 MiB limit and the carriage return still pass when those checks are removed from `smbctl`. F2 and F3 (low) are open.
[closed, fixed after the run] Outside 02.4: `inside_shares` in `smbctl` loops forever if `/shares` does not exist. `init-samba` creates it, so a normally started container is not affected (rootfs/usr/local/bin/smbctl)
[review] Review 2: build, lint, typecheck, unit tests, 38 integration tests and actionlint pass. F1, F2 and F3 are fixed (F1 verified by removing each check from `smbctl`); `harness.ts` is now as in block B, without the larger maxBuffer. No open findings.
[note] Recorded, awaiting commit.

## Task 02.5

[note] Blocks A and B used unchanged. New smbctl commands to name in the commit message: user-add, user-passwd, user-enable, user-disable, user-disconnect, user-del (user-disconnect approved by the owner). Lint, typecheck, unit tests (42 passed, 1 skipped), build, smoke test and 74 integration tests pass.
[review] Review 1: build, lint, typecheck, unit tests, smoke test and 74 integration tests pass. No high or medium findings; F1-F3 are low (tests for users without a Samba password, a stricter password-argument test, one outdated phrase in the epic).
[closed, fixed after the run] F1: no tests for users without a Samba password (user-disable, user-enable, user-passwd) (test/integration/smbctl-users.test.ts)
[closed, fixed after the run] F2: the password-argument test only looks at how a line starts and does not see `${password}` (test/unit/image-files.test.ts)
[closed, fixed after the run] F3: the epic says user-disconnect "is new compared with VISION.md", but VISION.md now has it (docs/epics/02-samba-engine-and-cli.md)
[note] Recorded, awaiting commit.

## Task 02.6

[closed, folder removed after the run] F1: empty untracked folder `smbctl;S` ends up in locally built images; delete it and rebuild (rootfs/usr/local/bin/smbctl;S)
[closed, fixed after the run] F2: the test for "nothing created" looks at four fixed paths only (test/integration/smbctl-shares.test.ts)
[closed, fixed after the run] F3: `check_folder` does not refuse folder names over 255 bytes; exit code 1 instead of 2, and new parent folders are left behind (rootfs/usr/local/bin/smbctl)
[closed, fixed after the run] F4: the epic says share-mkdir and share-disconnect are "new compared with VISION.md", but VISION.md now has them (docs/epics/02-samba-engine-and-cli.md)
[note] Recorded, awaiting commit.

## Task 02.7

[review] Review 1: build, lint, typecheck, unit tests (82 passed, 1 skipped on Windows), smoke test and 107 integration tests pass; the user functions also work against the real smbctl in a container. F1 (medium): no test notices when the second staleness check in the lock is removed. F2 and F3 (low) are open.
[review] Review 2: build, lint, typecheck, unit tests (83 passed, 1 skipped on Windows), smoke test and 107 integration tests pass; all acceptance criteria met. F1 and F2 are fixed (verified by putting each fault back in a copy). F3 (low) is still open.
[closed, fixed after the run] F3: when `user-del` fails and the undo fails too, the error says "Delete the user again", but that gives `not-found` (src/samba/users.ts)
[note] Recorded, awaiting commit.

## Task 02.8

[note] Blocks A-D used unchanged (formatted by Biome). Lint, typecheck, unit tests (118 passed, 1 skipped), image build and 107 integration tests pass.
[assumption] A failing `share-mkdir` rejects with the raw `SmbctlError`, as the plan's code does, so the test checks for that rather than a `ServiceError`.
[review] Review 1: build, lint, typecheck, unit tests (118 passed, 1 skipped on Windows) and 107 integration tests pass; all acceptance criteria met. No high or medium findings.
[closed, fixed after the run] F1: a first access with `rw` is not tested, only with `r` (test/unit/samba/shares.test.ts)
[note] Recorded, awaiting commit.
- [note] Push failed for 02.8 (no git remote); commit stays local.

## Task 02.9

[note] Blocks A-E used as given (formatted by Biome); `posh-samba` is staged as executable (mode 100755). Lint, typecheck, unit tests (164 passed), image build, smoke test and 113 integration tests pass.
[assumption] In the unit test a folder named `-rf` is given as `--path=-rf`, because `parseArgs` reads `--path -rf` as two options. Users type the same.
[review] Review 1: build, lint, typecheck, unit tests (164 passed, 1 skipped on Windows), smoke test and 113 integration tests pass; the code is identical to blocks A-E and also works by hand in a container. F1 (medium): the CLI unit tests do not notice a wrong `user enable` or a `note` printed as a `warning`.
[review] Review 2: F1 is fixed; the five faults tried against the CLI unit tests are now all noticed. Build, lint, typecheck, unit tests (165 passed, 1 skipped on Windows), smoke test and 113 integration tests pass. No open findings.
[note] An empty, untracked folder `rootfs/usr/local/bin/smbctl;S` from before this task is copied into locally built images. Git ignores it, so it is not committed; delete it by hand.
[note] Recorded, awaiting commit.

- [note] Task 02.9: push failed (no git remote); commit stays local.

## Task 02.10

[note] Added test/integration/end-to-end.test.ts and recreate.test.ts, and updated README.md, VISION.md, the epics 02 and 04 and CLAUDE.md. Lint, typecheck, unit tests (165 passed), image build, smoke test, compose config check and 134 integration tests pass.
[assumption] The tests use the harness's `connect` for open connections and reset the shared state (users, passwords, Data access) before each scenario, so each test can run on its own.
[assumption] In epic 02 "Done when", the items about the CLI, shell/passwords and VISION.md are ticked; the client and CI items stay unticked with the notes the task gave.
[review] Review 1: all requirements and acceptance criteria met. Lint, typecheck, unit tests (165 passed, 1 skipped on Windows), image build, smoke test and 134 integration tests pass. Faults put into copies of the image made the matching new tests fail. Five low findings, no high or medium.
[closed, fixed after the run] F1: The test for a user without access repeats part of the next test, because nobody has access to `Other` (test/integration/end-to-end.test.ts)
[closed, fixed after the run] F2: The parameter `cutOff` of `reduce` is always "tv" (test/integration/end-to-end.test.ts)
[closed, fixed after the run] F3: No test with a connected client for a share that is no longer read-only, or a changed comment or visibility (VISION.md)
[closed, fixed after the run] F4: The `chown -R` command lacks `sudo`, and the restart after a manual edit of config.json is not mentioned (README.md)
[closed, fixed after the run] F5: "Example: creating a share" leaves out the step `smbctl share-mkdir` (VISION.md)
[note] Recorded, awaiting commit.

## Task 03.1

[closed, fixed after the run] F1: requests rejected before routing (malformed request line, too large headers, missing Host) are answered without the security headers (src/app.ts)
[closed, fixed after the run] F2: the log test sends no cookie, so it does not show that cookies stay out of the log (test/unit/app.test.ts)
[note] Recorded, awaiting commit.
- [note] 03.1: git push failed, no remote configured; commit 623a52e is local.

## Task 03.2

[note] Implemented as planned; vendored files match the given SHA-256 checksums. Lint, typecheck, unit tests (206 passed, 1 skipped on Windows), image build and smoke test pass.
[assumption] Python edits briefly wrote CRLF into a few text files; converted back to LF.
[review] Review 1: lint, typecheck, unit tests (206 passed, 1 skipped on Windows), image build and smoke test pass; all acceptance criteria met. The page also loads in a real browser without Content Security Policy errors. No findings.
[note] Recorded, awaiting commit.

## Task 03.3

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (222 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) all pass.
[assumption] In the unit tests the lock file `config.lock` is ignored when checking that no temporary files are left.
[review] Review 1: lint, typecheck, unit tests, image build, smoke test and integration tests (145 passed) pass; the auth and config unit tests also pass on Linux in the image. One medium finding: no test covers an admin.json that exists but cannot be read. Two low findings.
[review] Review 2: F1, F2 and F3 are fixed; the new tests fail when each fix is undone. Lint, typecheck, unit tests (226 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) pass. No open findings.
[note] Recorded, awaiting commit.

## Task 03.4

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (261 passed, 1 skipped on Windows), image build (amd64 and arm64), smoke tests on both and 145 integration tests pass. In a running container `session.key` has 32 bytes, mode 0600, owner 64000; only `-musl` prebuilds remain.
[assumption] `AdminStore.changePassword` takes the current `Admin`, so the test loads it first.
[assumption] The tests in app.test.ts and views.test.ts check the log via `web.log()` instead of a line array.
[review] Review 1: lint, typecheck, unit tests (261 passed, 1 skipped on Windows), image build and smoke test on amd64 and arm64, and integration tests (145 passed) pass. The session, CSRF and login checks were each removed in a copy, and the tests failed every time. One low finding: the idle test does not show the renewal its name promises.
[closed, fixed after the run] F1: the test "ends after the idle time and renews on use" passes without the renewal, because both cookies have expired when it checks them (test/unit/auth/session.test.ts)
[note] Recorded, awaiting commit.

## Task 03.5

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (286 passed, 1 skipped on Windows), image build and smoke test pass.
[assumption] In the tests the `retry-after` header is compared as the string "900", as inject returns headers as strings.
[review] Review 1: lint, typecheck, unit tests (286 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) pass; the code does what the task asks. Two medium findings in the tests: F1, a login test needs a fast machine and fails with 2 CPUs; F2, no test notices when two of the three refunds of attempts are removed.
[review] Review 2: lint, typecheck, unit tests (286 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) pass; all acceptance criteria met. F1 and F2 are fixed: the login test also passes with 0.5 CPU, and removing any of the three refunds now makes a test fail. No open findings.
[note] Recorded, awaiting commit.

## Task 03.6

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (312 passed, 1 skipped on Windows), image build, smoke test (check 9) and integration tests (145 passed) pass.
[assumption] The existing test in session.test.ts that builds extra apps now also passes a `SetupMode`.
[review] Review 1: lint, typecheck, unit tests (312 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) pass; all acceptance criteria met, also tried against the built image. One medium finding: F1, the test of a claim and checks at the same time also passes without the protection it is meant to test. Three low ones (F2-F4).
[review] Review 2: lint, typecheck, unit tests (312 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) pass; all acceptance criteria met. F1, F3 and F4 are fixed: the test of a claim and a check at the same time now fails without the protection. One low finding is open: F2, no test notices when the wizard no longer gives attempts back.
[closed, fixed after the run] F2: no test notices when the wizard no longer gives attempts back (src/routes/setup.ts)
[note] Recorded, awaiting commit.

## Task 03.7

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (320 passed, 1 skipped on Windows), image build and smoke test pass.
[assumption] The session.test.ts test that builds extra apps now also passes `store` from withWeb.
[review] Review 1: lint, typecheck, unit tests (320 passed, 1 skipped on Windows), image build, smoke test and integration tests (145 passed) pass; all acceptance criteria met. One low finding is open: F1, the test "shows commands that exist in the CLI" does not compare with the CLI.
[closed, fixed after the run] F1: the test "shows commands that exist in the CLI" does not compare with the CLI (test/unit/routes/dashboard.test.ts)
[note] Recorded, awaiting commit.

## Task 03.8

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (326 passed, 1 skipped on Windows), image build and smoke test pass.
[closed, fixed after the run] F1: the name of the test "blocks the form after 10 wrong passwords, but not the browser or the limit for everyone" promises coverage of the limit for everyone that is not there (test/unit/routes/account.test.ts)
[note] Recorded, awaiting commit.

## Task 03.9

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (334 passed, 1 skipped on Windows), image build, smoke test and integration tests (146 passed) pass.
[assumption] Line endings of edited files were kept as LF; `npm run format` fixed the wrapped `waitFor` signature.
[note] Recorded, awaiting commit.

## Task 03.10

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (334 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass. Both compose examples pass `docker compose config --quiet` and fail without `LAN_IP`.
[assumption] The web UI redirects with status 303, not 302, so the integration test expects 303.
[assumption] The README table gives `TZ` the default "none" (the image has no default for it).
[note] The proxy example was only checked with `docker compose config`, as planned.
[review] Review 1: build and all tests pass (155 integration tests). F1 (medium): the "same password" case after `reset-admin` is not tested. F2 and F3 (low) are open.
[review] Review 2: build and all tests pass (155 integration tests). F1, F2 and F3 are fixed (F1 verified with a faulty image). No open findings.
[note] Recorded, awaiting commit.

## Task 04.1

[review] Review 1: lint, typecheck, unit tests (361, 360 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. No findings.
[note] Recorded, awaiting commit.
- [note] Push failed for 04.1 (commit a8fad86): no usable remote/access. Commit is local.

## Task 04.2

[review] Review 1: lint, typecheck, unit tests (365, 364 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. No findings.
[note] Recorded, awaiting commit.
- [note] 04.2: git push failed (access rights); commit is local.

## Task 04.3

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (384, 383 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass.
[review] Review 1: lint, typecheck, unit tests (384, 383 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. No findings.
[note] Recorded, awaiting commit.
- [note] 04.3: git push failed, no remote configured; commit ebdc1e6 stays local.

## Task 04.4

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (398, 397 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass.
[review] Review 1: lint, typecheck, unit tests (398, 397 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. No findings.
[note] Recorded, awaiting commit.
- [note] 04.4: git push failed, no remote configured; commit da3145f stays local.

## Task 04.5

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (414, 413 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass.
[review] Review 1: lint, typecheck, unit tests (414, 413 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. No findings.
[note] Recorded, awaiting commit.
- [note] Push failed for 04.5: no git remote configured. The commit stays local.

## Task 04.6

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (430, 429 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass.
[review] Review 1: lint, typecheck, unit tests (430, 429 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. No findings.
[note] Recorded, awaiting commit.

## Task 04.7

[note] Implemented as planned using the given code. Lint, typecheck, unit tests (439, 438 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass.
[review] Review 1: lint, typecheck, unit tests (439, 438 passed, 1 skipped on Windows), image build, smoke test and integration tests (155 passed) pass; all acceptance criteria met, code matches the plan. One low finding (F1: aria-label of the switch button does not contain its visible text).
[closed, fixed in 04.9] F1: aria-label of the switch button does not contain its visible text "Change to ..." (src/views/share-access.eta)
[note] Recorded, awaiting commit.
- [note] 04.7: push failed, no git remote configured; commit cb8c601 is local.

## Task 04.8

[review] Review 1: lint, typecheck, unit tests (439, 438 passed, 1 skipped on Windows), image build, smoke test and integration tests (167 passed, 12 in management.test.ts) pass; all acceptance criteria met, code and docs match the plan. No findings.
[note] Recorded, awaiting commit.

## Task 04.9

[review] Review 1: lint, typecheck and unit tests (439, 438 passed, 1 skipped on Windows) pass; the new test fails with the old aria-label; all acceptance criteria met. No findings.
[note] Recorded, awaiting commit.

- [note] 04.9: git push failed (the repo has no remote); the commit stays local.

## Task 05.1

[closed, fixed in 05.9] F1: when both a step and its undo fail, the original text of a translated undo error is lost from the details and the log (src/samba/transaction.ts, src/errors.ts)
[closed, fixed in 05.9] F2: the test for rule 1 does not compare the full message, and no CLI test covers an original of several lines (test/unit/samba/error-text.test.ts, test/unit/cli/run.test.ts)
[note] Recorded, awaiting commit.

## Task 05.2

[note] Implemented as planned. Lint, typecheck, unit tests (478, 477 passed, 1 skipped on Windows), image build, smoke test and integration tests (169 passed) pass. shellcheck is not installed.
[closed, fixed in 05.9] F1: an encrypted client is shown as "off" until it sends its first request on the share (src/samba/status.ts)
[closed, fixed in 05.9] F2: no tests for the sort order, encryption from the session and a session found by its record key, and the sudo test does not match the plain message (test/unit/samba/status.test.ts, test/unit/cli/run.test.ts)
[note] Recorded, awaiting commit.

## Task 05.3

[note] Implemented as planned. Lint, typecheck, unit tests (489, 488 passed, 1 skipped on Windows), image build, smoke test and integration tests (169 passed) pass.
[closed, fixed in 05.9] F2: the refresh closes an opened "Details" within 10 seconds (src/views/status.eta)
[note] Recorded, awaiting commit.

## Task 05.4

[assumption] Review fix: the rotation concurrency test uses maxBytes 30000 (one rotation, all 400 lines checked) instead of the plan's 4000; a separate 4000 case checks only that each writer has no gaps. append now starts with a newline when audit.log ends in a cut line.
[closed, fixed in 05.9] F4: the newline that ends a cut line is not counted in the size check, so audit.log can end one byte over the limit (src/audit/audit-log.ts)
[note] Recorded, awaiting commit.

## Task 05.5

[note] Implemented as planned. Lint, typecheck, unit tests (540, 539 passed, 1 skipped on Windows), image build, smoke test and integration tests (170 passed) pass.
[assumption] src/cli.ts wraps the whole start (also containerService) in the try, so any start-up error prints `error: <message>` with exit code 1.
[closed, fixed in 05.9] F1: the "POST" column of the routes table is never used (test/unit/routes/audit-changes.test.ts)
[note] Recorded, awaiting commit.

## Task 05.6

[note] Recorded, awaiting commit.

## Task 05.7

[note] Implemented as planned. Lint, typecheck, unit tests (565, 564 passed, 1 skipped on Windows), image build, smoke test and integration tests (170 passed) pass.
[closed, fixed in 05.9] F1: with a single page of entries, the page navigation is rendered as a landmark with an empty list (src/views/audit.eta)
[note] Recorded, awaiting commit.

## Task 05.8

[note] Recorded, awaiting commit.

## Task 05.9

[note] The real `smbstatus --json` (Samba 4.23.14) for an encrypting `smbclient` (`--client-protection=encrypt`) has a session with a cipher and degree "partial" throughout. The tcon says cipher "-" and degree "none" until the first request on the share (such as `ls`), and then has the cipher with degree "full". The page shows "unknown" until then and the cipher after, never "off". A client without encryption is "off" before and after.
[assumption] The ids of the "Details" on the dashboard are `status-detail-` and the first 12 hex digits of a SHA-256 of the text, with `hx-preserve`. Checked in the built-in browser with the real htmx 2.0.11: the opened "Details" is kept over refreshes, a new text shows a closed one, and it goes when the error goes.
[note] An integration test connects `smbclient` with and without encryption and checks `posh-samba status`.
[closed, fixed after 05.9] F4: a test comment says the tcon of an encrypting client says "none", without "before its first request on the share" (test/unit/samba/status.test.ts)
[note] Recorded, awaiting commit.

## Task 06.1

[closed, fixed in 06.7] F1: `lan_address` accepts malformed addresses such as `999` or `1.2.3.4.5`, because it only checks for digits and dots (rootfs/usr/local/bin/smbctl)
[note] Recorded, awaiting commit.

- [note] Push of 06.1 failed (no usable remote or access); commit b19bcd7 is local.

## Task 06.2

[closed, fixed in 06.7] F1: the comment above `readSettings` is no longer true, because `init-samba` already stops the container on a wrong value (src/startup.ts)
[note] Recorded, awaiting commit.
- [note] 06.2: git push failed (no remote or access); commit is local.

## Task 06.3

[note] Implemented as planned with the given code. Lint, typecheck, unit tests (630 passed, 1 skipped on Windows), image build, smoke test on amd64 and arm64, and integration tests (195 passed) pass. ShellCheck (`-s sh`) on init-samba, stage2-hook and wsdd/run: no findings.
[note] `init-samba` (runs as root) was extended: it reads an optional third word and writes `/run/posh-samba-network/server-name`. `smbctl` and the sudoers rule were not changed.
[note] Step 9 of the plan stages `rootfs/etc/s6-overlay` with `git add` and sets the executable bit; that was done and is the only staging.
[closed, fixed in 06.7] F1: no test checks the startup log line "network discovery is on: ..." (test/integration/discovery.test.ts)
[note] Recorded, awaiting commit.
- [note] 06.3: git push failed (no access to origin); commit 8a77797 is local, next push retries.

## Task 06.4

[assumption] The new `discovery/avahi/run` is not staged with the executable bit (the worker must not stage); the Dockerfile's `chmod 0755 /etc/s6-overlay/discovery/*/run` makes it executable in the image. Run `git add rootfs/etc && git update-index --chmod=+x rootfs/etc/s6-overlay/discovery/avahi/run` when committing.
[closed, fixed in 06.7] F1: the test for a second address on the LAN interface asks before Avahi has registered it, so it passes also without `publish-addresses=no` (test/integration/discovery.test.ts)
[note] Recorded, awaiting commit.
- [note] 06.4: git push failed (no upstream/remote); commit stays local.

## Task 06.5

[note] Recorded, awaiting commit.
- [note] 06.5: git push failed (no remote configured); commit stays local.

## Task 06.6

[note] Documentation only. Lint, typecheck, unit tests (637 passed, 1 skipped), image build, smoke test and integration tests (200 passed) pass. The compose example passes `docker compose config --quiet` with LAN_IP and fails without it. The epic item for the check by hand and for CI stay open, as the task says.
[note] Epic 06 "Done when" items were ticked except the check by hand and CI; the epic front matter `status` was left as it was.
[closed, fixed in 06.7] F3: The host networking paragraph says to keep `TRUSTED_PROXY` as it is, but `compose.discovery.example.yaml` has none, and its `WEBUI_URL` does not fit a proxy (README.md)
[note] Recorded, awaiting commit.
- [note] 06.6: git push failed (no remote configured); commit 1778fb6 stays local.

## Task 06.7

[note] Recorded, awaiting commit.
- [note] 06.7: git push failed (access rights / remote); commit 293c8d4 stays local.

## Task 09.1

[note] Recorded, awaiting commit.

## Task 09.2

[note] The 413 form (larger than 16 KiB) loads fine in Chrome, so it was kept. check:pages runs in about 25 s; --all fails as expected (88 width, 1000+ focus problems), nothing about path-prefix and no 'Tab reaches nothing'. Tried the CSP, expect() and --mockup cases; all behave as the task says.
[closed, fixed in 09.12] F1: focusName uses a select's textContent, so problems about a select are split over several output lines (test/pages/in-page.js)
[closed, fixed in 09.12] F2: the second line of the rewritten top comment is about 105 characters, the rest wrap at about 80 (.github/workflows/ci.yml)
[note] Recorded, awaiting commit.

## Task 09.3

[review] Review 1: lint, typecheck, unit tests (641: 640 passed, 1 skipped on Windows), check:pages (5 pages judged, also with --mockup), image build, smoke test and integration tests (202 passed) pass; app.css equals the mockup CSS with exactly the changes of step 6; all acceptance criteria met. Two low findings: F1, three templates have CRLF in the working copy (normalized on commit); F2, no unit test pins that login, setup and closed use the new layout.
[closed, fixed in 09.12] F1: dashboard.eta, shares.eta and user.eta have CRLF in the working copy; normalized on commit (src/views/dashboard.eta, src/views/shares.eta, src/views/user.eta)
[closed, fixed in 09.12] F2: no unit test pins that login, setup and closed use the new layout, nor docker logs sambadrome on /setup (test/unit/views.test.ts)
[note] Recorded, awaiting commit.

## Task 09.4

[note] Done as planned. Lint, typecheck, unit tests (641 passed, 1 skipped), check:pages (also --mockup; 13 pages judged), image build, smoke test and integration tests (202 passed) pass. Left uncommitted.
[note] Recorded, awaiting commit.

## Task 09.5

[closed, fixed in 09.12] F1: the doc comment of statusPart says '"loaded" is loaded when it is not given', which repeats a word and does not say what is loaded (src/routes/dashboard.ts)
[note] Recorded, awaiting commit.

## Task 09.6

[note] Done as planned. Lint, typecheck, unit tests (641 passed, 1 skipped), check:pages (also --mockup; 22 pages judged), image build, smoke test and integration tests (202 passed) pass. shares.eta now has LF endings (it had CRLF). Left uncommitted.
[review 1] Build, lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup, smoke test and integration tests (202 passed) pass. All acceptance criteria met. Open: F1 (low) no test asserts "None" for a user without shares.
[closed, fixed in 09.12] F1: no test asserts "None" in the list of users for a user without shares (test/unit/routes/users.test.ts)
[note] Recorded, awaiting commit.

## Task 09.7

[note] Done as planned. Lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (32 pages judged, 35 forms sent), image build, smoke test and integration tests (202 passed) pass. Left uncommitted.
[review 1] Build, lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (32 pages, 35 forms), smoke test and integration tests (202 passed) pass. All acceptance criteria met. Open: F1 (low) no test asserts the checkbox labels, the "Options" group or "Cancel" on the new-share, edit-share and new-user pages.
[closed, fixed in 09.12] F1: no unit test asserts `<label for>` on the checkboxes, the "Options" group or the Cancel link on the form pages (test/unit/routes/shares.test.ts, users.test.ts)
[note] Recorded, awaiting commit.

## Task 09.8

[note] Done as planned. Lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (40 pages judged, 35 forms sent), image build, smoke test and integration tests (202 passed) pass. Left uncommitted.
[review 1] Build, lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (40 pages, 35 forms), smoke test and integration tests (202 passed) pass. All acceptance criteria met. Open: F1 (medium) the "Read-only" tag stretches across the access panel because `.text` is a grid; F2 (low) no unit test asserts the "Read-only" label.
[review 2] Build, lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (40 pages, 35 forms), smoke test and integration tests (202 passed) pass. F1 and F2 fixed. No open findings.
[note] Recorded, awaiting commit.

## Task 09.9

[note] Done as planned. Lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (45 pages judged, 35 forms sent), image build, smoke test and integration tests (202 passed) pass. Left uncommitted.
[review 1] Build, lint, typecheck, unit tests (641 passed, 1 skipped), check:pages --mockup (45 pages, 35 forms), smoke test and integration tests (202 passed) pass. All acceptance criteria met. Open: F1 (low) the red panel's sentence and the enabled hint are not asserted by a unit test.
[closed, fixed in 09.12] F1: the red panel's sentence and the enabled hint on a user's page are not asserted by a unit test (test/unit/routes/users.test.ts)
[note] Recorded, awaiting commit.

## Task 09.10

[note] Recorded, awaiting commit.

## Task 09.11

[closed, fixed in 09.12] F1: no unit test asserts that /public/pico-2.1.1.min.css gives 404 (test/unit/views.test.ts)
[note] Recorded, awaiting commit.

## Task 07.1

[note] Done as planned. Commit message must call out that root is now reached through the s6 service smbctl instead of sudo; in smbctl only the header comment changed. `git rm` was followed by unstaging, so the deletion of etc/sudoers.d/webui is unstaged. Lint, typecheck, unit tests (646 passed, 1 skipped), check:pages, image build, ShellCheck, smoke test and integration tests (202 passed) pass.
[note] Also checked by hand with no-new-privileges: the container starts, and with the service stopped `sambadrome status` shows the new message with the s6-ipcclient text as detail. The stopped container `sd-071-check` was left behind (a safety check refused a command with a removal); `docker rm sd-071-check` removes it.
[closed, fixed in 07.12] F1: the comment on the line `smbctl/` in "Repository layout" does not line up with the others (VISION.md)
[note] Recorded, awaiting commit.

## Task 07.2

[note] Done as planned. The commit message must call out that init-samba, which runs as root, is changed (chmod on /data/config now runs with the group PGID). Lint, typecheck, unit tests (646 passed, 1 skipped), image build, ShellCheck, smoke test and integration tests (208 passed) pass; check:pages was not run, as no page changed.
[note] Recorded, awaiting commit.

## Task 07.3

[note] Done as planned. Plain `docker stop` gives exit code 0 (1.5 s idle, 2.5 s with a request that never ends). Lint, typecheck, unit tests (647 passed, 1 skipped), image build, smoke test and integration tests (209 passed) pass. Left uncommitted.
[note] Recorded, awaiting commit.

## Task 07.4

[note] Done as planned; the script only adds a `port` variable. Lint, typecheck, unit tests (648 passed, 1 skipped), image build, ShellCheck, smoke test and integration tests (217 passed) pass; check:pages was not run, as no page changed. Left uncommitted.
[closed, fixed in 07.12] F1: The health check bullet says the web UI listens on 127.0.0.1 by default (it is 0.0.0.0; only the check asks 127.0.0.1), and "does smbd and the web UI answer?" should be "do" (VISION.md)
[note] Recorded, awaiting commit.

## Task 07.5

[note] The commit message must call out that smbctl is changed (a password with a NUL byte and a share path that ends in a space are refused, and user names are compared as text) and that init-samba is changed (hard links in /data/config are left alone). Before this, `path = /shares/.. ` sent directly to `smbctl apply` made smbd serve `/`.
[assumption] Besides docs/security.md, a link to it was added in README.md and VISION.md ("Security" and "Repository layout").
[disagreement] Found, not fixed, as the plan only fixes what breaks the boundary: Samba reads two spaces in a share path as one, so a share for `a  b` serves the folder `a b` (web UI and CLI too). Worth a task of its own.
[note] Fixed after review 1: smbctl compared user names as numbers in awk. A user named `Nan` or `inf` could not be changed or deleted, and the next start failed; `10` and `010` collided.
[note] Recorded, awaiting commit.

## Task 07.6

[closed, fixed in 07.12] F1: the argument of `share-mkdir` is not checked when a share is added, only the text for `apply` (test/unit/difficult-values.test.ts)
[closed, fixed in 07.12] F2: the check that `shell` is never set misses the shorthand `{ shell }` (test/unit/difficult-values.test.ts)
[note] Recorded, awaiting commit.

## Task 07.7

[assumption] In `LOOSER`, "a space at the end" no longer lists `folder`: since 07.5 `smbctl` refuses a share path that ends in a space, so the planned entry was out of date.
[note] Lint, typecheck, unit tests (768 passed, 1 skipped), image build, smoke test and integration tests (235 passed) pass. With `%` and `"` removed from the comment check in `smbctl`, the `apply` test failed; `smbctl` was then restored. Only test files changed; no security fault found.
[closed, fixed in 07.12] F1: the accounts are not checked after refused values in the web UI and on the command line, only in direct calls to `smbctl` (test/integration/input.test.ts)
[closed, fixed in 07.12] F2: the accepted risks do not name the folders and user lists that only a direct `smbctl apply` accepts (docs/security.md)
[note] Recorded, awaiting commit.

## Task 07.8

[note] Done as planned. The image has never been scanned: the first Grype scan runs in CI after the push, and a finding with a fix stops the publishing of `edge`. Lint, typecheck, unit tests (768 passed, 1 skipped), check:pages, npm audit, ShellCheck (13 scripts), actionlint, image build, smoke test and integration tests pass. Left uncommitted.
[note] "What is scanned is what is published" rests on the GitHub cache, as planned: if the entry for amd64 is evicted, or another run on `main` overwrites it between the jobs `scan` and `image`, the published layers can differ from the scanned ones.
[note] Recorded, awaiting commit.

## Task 07.9

[ruling] The owner approved the CLAUDE.md edit in chat, and the orchestrator made it with the text below. Finding F1 of review 1 is fixed by that; no other change to CLAUDE.md is needed.
[disagreement] Security finding, not fixed (this task changes no code): an anonymous SMB session can list the visible shares (with comment and folder) and the user names, and reads a hidden share whose name it guesses (`restrict anonymous = 0`); Samba also never locks an account. Seen against `sambadrome:dev`. Both are written under "What remains" in docs/security.md. Worth a task before v1.0: `restrict anonymous = 2` in `[global]` (smb-conf.ts, smbctl, rootfs smb.conf, VISION.md), then update docs/security.md and VISION.md "Security".
[ambiguity] CLAUDE.md is not changed: the worker's rules do not let a task given by another agent change it. To meet plan step 4, apply by hand. In "Status:", after "06 (network discovery)" add ", 07 (hardening)" (before "and 09"), and append the sentence: "The container runs without `sudo`, with only the capabilities in the compose examples and with `no-new-privileges`, and Docker shows its health." Under "Rules that must not be broken", append to "The web process runs without root.": "A change to what runs as root, or to the compose examples' privileges, updates [docs/security.md](docs/security.md) in the same change."
[note] Recorded, awaiting commit.

## Task 07.10

[note] Lint, typecheck, unit tests (768 passed, 1 skipped), image build, smoke test and integration tests (235 passed) pass. In the built image busybox, busybox-binsh and ssl_client are 1.38.0-r13, `apk upgrade -s` has nothing to do, there is no setuid or setgid program, and Grype (official image, latest; `--only-fixed --fail-on high` with `.grype.yaml`) finds no vulnerabilities. arm64 was not built here.
[closed, fixed in 07.12] F1: "Open risk" still begins with "The image has never been scanned", right above the paragraph on the first scan (tasks/07-overview.md)
[note] Recorded, awaiting commit.

## Task 07.11

[note] `restrict anonymous = 2` alone refuses every call of the plan; no other setting was added. It changes what `smbctl` (root) accepts as `[global]`: call that out in the commit message.
[disagreement] Not closed: the anonymous session itself is still accepted, and a tree connect answers ACCESS_DENIED for a share that exists and BAD_NETWORK_NAME for one that does not, so a guessed share name (also a hidden one) is confirmed. No details leak. No setting that would close this without changing things for logged-in clients is known to me. Written in docs/security.md.
[note] Check by hand: that Windows Explorer, macOS Finder and Linux file managers (GNOME Files, Dolphin) still ask for a password and then list the shares when `\\server` or `smb://server` is opened. Old GNOME bug reports say gvfs browsed only anonymously, which would now list nothing; opening `smb://server/<share>` directly is not affected. Not tested here. Windows and Finder: nothing found that says they need an anonymous session.
[ambiguity] README.md does not mention anonymous sessions, so it is not changed.
[note] Recorded, awaiting commit.

## Task 07.12

[note] 07.1 F1 needed no change: the comments in "Repository layout" already line up, as 07.9 (af71c10) moved the one on `smbctl/`.
[note] No fault was found in `src/` or `rootfs/`; only tests and documents changed. Each new or stricter test was seen to fail: `share-mkdir` with another folder, `{ shell }` added to the call of `execFile`, and an image in which a refused `user add` first creates an account (both the web UI and the command line test failed).
[review 1] Build, lint, typecheck, unit tests (769 passed, 1 skipped), smoke test and integration tests (241 passed) pass. All acceptance criteria met, and the new tests were seen to fail in a copy and a changed image. One low finding: F1 (VISION.md, why the health check is not logged).
[closed, fixed by the orchestrator after 07.12] F1: the health check bullet gives the wrong reason why nothing is logged: static files are left out of the log, not pages without a login (VISION.md)
[note] Recorded, awaiting commit.

## Task 08.1

[note] Recorded, awaiting commit.

## Task 08.2

[note] Released v0.6.0 from commit 7ac16d1a945cbc237f6301430265de02e635b31e, digest sha256:aace9d87ccd858fc1bf63ec342c837b309f5fdc21426d83786af84a6efd773a2 (same as sha-7ac16d1). CI: https://github.com/hendrikwhansen/sambadrome/actions/runs/51164046047 ; release: https://github.com/hendrikwhansen/sambadrome/actions/runs/51165947274 (both succeeded on the first attempt). Pulled anonymously; the smoke test passed on linux/amd64 and linux/arm64.
[note] F1, closed after the run: The "Status" paragraph does not list epic 08 as implemented, or say that a git tag vX.Y.Z publishes that version (CLAUDE.md)
[note] Recorded, awaiting commit.

## Task 11.1

[note] This changes what `smbctl` (root) accepts as `[global]`: four more lines, for Macs (`vfs_fruit`, `streams_xattr`). Call that out in the commit message.
[review 1] No findings. Build, lint, typecheck, ShellCheck, unit tests (770 passed, 1 skipped), smoke test and integration tests (246 passed) pass. All acceptance criteria met. Four of the five new integration tests were seen to fail without the settings; the fifth only checks that testparm gives no warning.
[note] Recorded, awaiting commit.

## Task 11.2

[note] This changes what `smbctl` (root) accepts in a share: `fruit:time machine = yes` with `fruit:time machine max size = <whole GB in bytes, 1 to 1,000,000>`, only together. Call that out in the commit message.
[note] Recorded, awaiting commit.

## Task 11.3

[review 1] No findings. Build, lint, typecheck, unit tests (789 passed, 1 skipped), smoke test and integration tests (273 passed) pass. All acceptance criteria met. Until 11.5, the web UI shows no text for the error on "Read-only" when a Time Machine share is edited there; 11.5 plans it.
[note] Recorded, awaiting commit.

## Task 11.4

[review 1] Build, lint, typecheck, unit tests (811 passed, 2 skipped on Windows; the changed files also on Linux), page check, smoke test and integration tests (276 passed) pass. All acceptance criteria met. Two low findings, both in code given by the plan: F1 (free space counted with `bsize` instead of `frsize`) and F2 (an unusual `Info.plist` is not read exactly as Samba does).
[closed in 11.9] F1: free space is counted with `bsize` instead of `frsize`, too large on a disk where they differ (src/samba/service.ts)
[closed in 11.9] F2: an unusual `Info.plist` is not read exactly as Samba does, so the warning can be missing or wrong (src/samba/time-machine.ts)
[note] Recorded, awaiting commit.

## Task 11.5

- [assumption] The edit page also shows the limit field when the limit was refused, so that a limit sent for an ordinary share by a hand-made request has a visible error. The plan shows it for Time Machine shares only.
- [note] Recorded, awaiting commit.

## Task 11.6

[note] This extends `smbctl` (root): `apply` now also writes and removes `/etc/avahi/services/timemachine.service`. Call that out in the commit message.
[closed in 11.9] F1: when Avahi's file cannot be replaced, the old one stays, so a hidden or deleted Time Machine share can still be announced (rootfs/usr/local/bin/smbctl)
[note] Recorded, awaiting commit.

## Task 11.7

- [note] Closed after epic 13: the text for CLAUDE.md in `tasks/11-overview.md` ("For the owner") waited for the owner, and the epic's item about the guide and the documents stayed open until then.
- [note] Accident on the development machine: the worker's check of the guide used the container name `sambadrome`, which a local container already had. A user `alice` was added to it, and the container was then removed (`docker rm -f -v`). The named volumes `sambadrome-config`, `sambadrome-state` and `sambadrome-shares` are still there. To put it right, create the container again on them and run `sambadrome user del alice`.
- [review 1] No findings. Build, lint, typecheck, unit tests (831 passed, 2 skipped), smoke test and integration tests (285 passed) pass. All acceptance criteria met.
- [note] Recorded, awaiting commit.

## Task 11.8

[note] Blocked before the release: auto mode denied `git tag v0.7.0 5c8447040bd9f7539c76f0e51fd4ef6bc53bad86 && git push origin refs/tags/v0.7.0` ("Destructive or Unwanted Actions"), so no tag was created or pushed and `0.7.0` is not published. To finish: the owner allows or runs that command, then the task goes on from step 6.
[note] Ready to release: CI passed on 5c8447040bd9f7539c76f0e51fd4ef6bc53bad86 (https://github.com/hendrikwhansen/sambadrome/actions/runs/51229015474); `sha-5c84470` has digest sha256:1329610f25474012d75a104c5a8554bfaedb79f3bdd02c6f13ebc814d3272862, and `0.7.0` was not found.
[note] The owner's decision in chat: push the tag `v0.7.0` when CI has passed. The commit to release is c6f98eadf54e474b1416fdbfce1577b6a3e6a5a1 (11.9), not the one of 11.7, so that the fixes are in the version. The orchestrator pushed the tag on that commit after CI had passed (https://github.com/hendrikwhansen/sambadrome/actions/runs/51335634105), so the task goes on from step 6.
[note] Released `0.7.0` from c6f98eadf54e474b1416fdbfce1577b6a3e6a5a1, digest sha256:d7fec233535f5f4cac28a2d678e5480bb6410d166150c7003b094cc549610dc3 (the same as `sha-c6f98ea`); CI run https://github.com/hendrikwhansen/sambadrome/actions/runs/51335634105 and release run https://github.com/hendrikwhansen/sambadrome/actions/runs/51337314318 succeeded; the image was pulled with an empty `DOCKER_CONFIG`, and the smoke test passed on linux/amd64 and linux/arm64.
[note] The check with a real Mac in the epic can now be done with `ghcr.io/hendrikwhansen/sambadrome:0.7.0`.

[note] Recorded, awaiting commit.

## Task 11.9

[note] `smbctl`, which runs as root, was changed: `apply` removes `/etc/avahi/services/timemachine.service` when it cannot replace it. Call it out in the commit message.
[disagreement] Samba in the image does not stop at a first `band-size` key line with other text after it: it takes a later line that has only the key, and the backup is counted. Samba also requires only blanks before the key. `bandSize` does as Samba (checked by `test/integration/time-machine.test.ts` with `test/info-plists.ts`).
[note] Two exotic differences from Samba are left in `bandSize`, outside this finding: Samba stops reading at a NUL byte, and it also reads a number of more than 15 digits.
[assumption] The warning for an announcement that was removed now starts "Time Machine shares are not announced with mDNS"; the tests of the two failures use stand-ins for `mktemp`, `mv` and `rm` earlier in the PATH of `smbctl`, inside the test container.
[note] Found while testing, not one of the three findings and not fixed: Avahi compares the time of `timemachine.service` in whole seconds, so of two changes to the file within the same second it only announces the first, until a later change or a restart. Seen in the image with two `share add` right after each other, and confirmed by writing the file twice with the same time. A share hidden or deleted that fast can still be announced by name.
[closed in 11.10] F1: "An old announcement can stay" does not say that Avahi misses the second of two changes within the same second, so a share hidden or deleted that fast can still be announced (docs/security.md)
[note] Recorded, awaiting commit.

## Task 11.10

[note] `smbctl` (runs as root) was changed: `announce` gives a new `timemachine.service` a later time, in whole seconds, than the file it replaces, with `touch`, before moving it into place. No new process runs as root, and no input becomes part of a path or a command. The commit message must call this out.
[note] Removal and a new file within the same second (step 3), tried in the image: Avahi saw the new file every time while it was running, also with no pause at all. It missed it only when it was held back with SIGSTOP from before the removal until after the new file. There is no old file to take the time from, and remembering it would take another file, so it is described in docs/security.md instead.
[closed in 13.10] F1: no test covers a failure to set the time of Avahi's file; it works when tried by hand (test/integration/discovery.test.ts)
[closed in 13.10] F2: the comment in `addBoth` still says that Avahi would miss a change within the same second, which is no longer true (test/integration/discovery.test.ts)
[closed in 13.10] F3: after many changes in a short time Avahi holds back the announcement, and no Time Machine share is announced until then: 14 changes in about 1 second took 12 seconds, and 20 more in about 2 seconds took 130 seconds. No old name is shown, and no change to the code is needed; a sentence in docs/time-machine.md now says that it can take a few minutes (tasks/owner-notes.md)
[note] Recorded, awaiting commit.
[note] The owner asked in chat for v0.7.1. The orchestrator pushed the tag on d69d17a048cc247c6f3432eec88f7ba0dacff36f after CI had passed (https://github.com/hendrikwhansen/sambadrome/actions/runs/51352198222). The release run https://github.com/hendrikwhansen/sambadrome/actions/runs/51354254464 succeeded: `0.7.1` has digest sha256:06ce3776d47b5437bc81f5ada8dd576d2f124472900e4f3f4f43da47c33827c7 (the same as `sha-d69d17a`), was pulled with an empty `DOCKER_CONFIG`, and passed the smoke test on linux/amd64 and linux/arm64. The README now names 0.7.1.

## Task 04.10

[note] `smbctl` (runs as root) was extended with `share-setaside` and `share-purge`, the first subcommands that delete users' files: root renames a folder under `/shares` and removes it when empty; the content is deleted as `shareowner`. The commit message must call this out.
[assumption] `deleteShare` still returns only notices; what happened to the files follows from them (`filesOutcome`). The audit log writes `files` only for a delete that was made, and a link or a file in the folder's path is also refused before anything changes.
[assumption] The web route already writes `files: kept` in the audit log, through a new optional `made` in `makeChange` that 04.11 can use.
[assumption] A deletion of files writes two `share.del` lines: `files: deleting` before the slow step (through `beforePurge` on `deleteShare`, which the web UI of 04.11 must pass too), then the outcome.
[closed in 13.10] F3: BusyBox `mv` in `share-setaside` copies and deletes as root when the file system refuses the rename across devices, in an unusual setup; docs/security.md describes it (rootfs/usr/local/bin/smbctl)
[note] Recorded, awaiting commit.

## Task 04.11

[assumption] When the folder of a share does not exist, the confirmation page says so and shows no checkbox. When the files cannot be deleted, the folder is not counted.
[assumption] The typed name is compared with the name in config.json, not with the one in the address, which may be written in another case. A wrong name is reported before the revision is checked, as nothing is changed either way.
[assumption] The request that deletes the files answers when they are gone, so a large folder keeps the browser (or a reverse proxy with a short timeout) waiting; the deletion goes on if the browser gives up.
[assumption] The approved design got a new page, Delete share, with its three states (unchecked, wrong name, files cannot be deleted).
[closed in 13.10] F1: when the audit log cannot be written, deleting a share with its files in the web UI shows the same warning twice, and no test covers a failed `deleting` line there (src/routes/shares.ts)
[note] Recorded, awaiting commit.

## Task 04.12

[note] The owner asked for the files to be deleted by default. The orchestrator limited this to the web UI, where the name must be typed: `share del` asks no question, and existing scripts rely on it keeping the files.
[assumption] The button reads "Delete the share and its files" while the box is checked, with CSS only; a browser without :has() shows "Delete the share". The page text is fixed and names the box, so it holds in both states.
[note] "After an error the box is as it was sent": a page that showed no box sends none, so if the box appears on the error page it is unchecked, which keeps the files.
[note] F1 is closed: VISION.md no longer says that the confirmation page tells "which folder is kept". The orchestrator fixed the sentence.
[closed in 13.10] F2: no test checks the advice to uncheck the box before a share is deleted and created again (src/views/share-edit.eta)
[note] Recorded, awaiting commit.

## Task 12.1

[closed in 13.10] F1: a mount below /storage that cannot be read (such as EIO or ESTALE) is left out with the warning that it "is not a folder", which is the wrong reason (src/startup-storage.ts, src/storage.ts)
[note] Recorded, awaiting commit.

## Task 12.2

[note] `smbctl` (runs as root) was changed: `share-mkdir`, `share-setaside` and `share-purge` take the name of a storage before the folder, and they and `apply` accept folders in every storage named in `/run/sambadrome-storage/names` (only root can write it), where before only `/shares`. A link from one storage to another is refused, and `share-mkdir` refuses a folder that is not on a mount. The commit message must call this out.
[note] Recorded, awaiting commit.

## Task 12.3

[note] The text about a leading `/` in a share path changed, so the tests that expected the old text were updated. The help of `share add` still says that the folder is relative to `/shares`, which is true until 12.4 adds `--storage`.
[note] Recorded, awaiting commit.
- [note] Outside the repository: the implementing worker overwrote `%TEMP%\edit.py` without checking whether it existed, so any earlier file there is lost. An existing `%TEMP%\edit2.py` also ran once by accident and stopped on its first step with a missing file; the lines the worker had appended to it were removed.

## Task 12.4

[assumption] The form for a new share has no field for the storage until 12.6, so an error about the storage would not have been shown. `src/views/share-new.eta` now shows it above the form (test in `test/unit/routes/shares.test.ts`); 12.6 can remove that when the field shows its own error.
[closed in 13.10] F1: no automatic test covers the timer that ends a command with exit code 137 when a disk never answers (src/cli.ts)
[note] Recorded, awaiting commit.

## Task 12.5

[assumption] VISION.md says that the log and `status` report a disk that is probably not mounted, and does not mention the dashboard yet; 12.7 adds that.
[note] Recorded, awaiting commit.

## Task 12.6

- [assumption] A storage that cannot be chosen is never shown as checked, also when it was the one that was sent: a checked, disabled button would satisfy `required` in the browser and send nothing.
- [assumption] With one storage the free space is not asked for, because it is not shown.
- [assumption] When a sent form finds that no storage can take a share, the page has both the error of the refused change at the top and the message in place of the form.
[closed in 13.10] F1: a form sent when there is no storage any more shows the same sentence twice, at the top and in place of the form (src/views/share-new.eta)
[note] Recorded, awaiting commit.

## Task 12.7

- [note] The README's "Dashboard" bullet does not mention the storages yet; 12.8 documents them.
- [note] In the session's scratchpad, the worker emptied a helper script named `edit.py` that an earlier worker of this run had left there. It had already been run; nothing in the repository is affected.
- [note] Task 12.8's plan does not name the README's "Dashboard" bullet, so whoever runs 12.8 must be told to add the storages there.
[closed in 13.10] F1: with two disks that do not answer, one with shares and one without, the first load of the dashboard takes about two seconds, not one (src/routes/dashboard.ts)
[closed in 13.10] F2: the page of a share that is not available still says that its files are deleted with it, which they cannot be (src/views/share.eta)
[note] Recorded, awaiting commit.

## Task 12.8

- [assumption] The README also says that several storages need 0.8.0 or later (or `edge`), and that `share del --delete-files` refuses when the storage is gone or its disk is probably not mounted.
- [assumption] The plan's trial names `access list`, which does not exist; `share list` was used to compare the access before and after each move.
- [ambiguity] "Mount a folder on the disk and not the disk itself" only stops anything with `create_host_path: false`, as Docker creates the folder with the short form. The README says so.
[closed in 13.10] F1: the advice to mount a folder on the disk only protects together with `create_host_path: false`, and a folder that Docker has already made must be removed first; the text only hints at it (README.md)
[closed in 13.10] F2: "Input" under "Security" reads as if the reserved share names were rejected for storages too (VISION.md)
[note] Recorded, awaiting commit.

## Task 13.1

- [note] `global_section` in `smbctl` (runs as root) was changed, from `SMB2_10` to `SMB2_02`. The commit message must call this out.
[note] Recorded, awaiting commit.

## Task 13.2

- [note] `check_candidate` in `smbctl` (runs as root) was changed: `apply` now accepts Time Machine without a limit. The commit message must call this out.
[closed in 13.6] F1: the non-goals still say that the limit is only what Samba tells "the Mac", where the other texts now say "every client" (VISION.md)
[note] Recorded, awaiting commit.

## Task 13.3

- [note] Until 13.4, the web UI still says that Time Machine "cannot be changed later" and is for backups "and nothing else" (src/views/share-new.eta). The command line can already do both, and VISION.md says what the web UI cannot do yet.
- [assumption] The usage of `share add` is `[--read-only] [--time-machine <GB>|no-limit|off]`, not one pair of alternatives, because `off` goes with `--read-only`.
[closed in 13.8] F1: the test "addShare without a limit adds no field for it" now creates a share with Time Machine on, so its name no longer fits, and another test covers the same (test/unit/samba/shares.test.ts)
[note] Recorded, awaiting commit.

## Task 13.4

- [ambiguity] "A Mac needs read/write access to back up." is shown when nobody in the list has read/write. A disabled user with read/write counts as having it, and is already tagged "Disabled" in the list.
[closed in 13.8] F1: the sentence that a Mac needs read/write access is left out when the only user with read/write is disabled (src/views/share-access.eta)
[note] Recorded, awaiting commit.

## Task 13.5

[closed in 13.6] F1: the paragraph about looking into the folders of shares says three times that links are not followed, and its last sentences nearly repeat each other (docs/security.md)
[note] Recorded, awaiting commit.

## Task 13.6

- [assumption] "Back to an older version" in the guide also says that going back to before 0.7 is enough with Time Machine turned off, and two open low findings that sat in the texts read here were fixed: 13.2 F1 (the non-goals) and 13.5 F1 (docs/security.md).

[closed in 13.8] F1: "Goals" says that only those whose access is reduced are disconnected, but turning Time Machine off closes all connections to the share (VISION.md)
[note] Recorded, awaiting commit.

## Task 13.7

The commit that was prepared here is superseded: see "Task 13.9" for the commit to release and the commands.

## Task 13.8

- [assumption] The note `access-after-reconnect` still counts a disabled user with read/write access, as the task names only the sentence on the page and the note `time-machine-needs-writer`. A disabled user has no open connection, so the note is only unneeded then, not wrong for anyone else.

[note] Recorded, awaiting commit.

## Task 13.9

**Published on 2026-12-25.** The owner asked the orchestrator in chat to push the tag. The release run passed (https://github.com/hendrikwhansen/sambadrome/actions/runs/51832585849), `0.8.0` has the digest below, it was pulled without a login, and the smoke test passed on both architectures. The README names `0.8.0`. The rest of this section is what was written before that.

Version 0.8.0 is ready for you to publish. Nothing was tagged or published.

- **Commit:** `f6bef4b3e1d4d373478896109e88e413a54218d5` ("Count only enabled users as Time Machine writers (task 13.8)"). No later commit on `origin/main` changes `src`, `public`, `rootfs`, `Dockerfile`, `package.json` or `package-lock.json`. Do not put the tag on an older commit.
- **CI:** passed on that commit, https://github.com/hendrikwhansen/sambadrome/actions/runs/51807185398.
- **Image:** `ghcr.io/hendrikwhansen/sambadrome:sha-f6bef4b`, digest `sha256:a3bb084bcc6b0dbe7370edd2400cbe0dd2890bf208bb16be5804afc545aa903a`, for `linux/amd64` and `linux/arm64`. It was pulled with an empty `DOCKER_CONFIG` (no login).
- **Smoke test:** passed on `linux/amd64` and on `linux/arm64` (with QEMU in Docker Desktop).

**Publish it** (Git Bash, from the root of the repository):

```sh
git tag v0.8.0 f6bef4b3e1d4d373478896109e88e413a54218d5
git push origin refs/tags/v0.8.0
```

A published version is public at once and is never overwritten, so a mistake means a new version number. If the release run fails, do not move or delete the tag before the reason is known.

**Follow it.** The second command takes the `databaseId` that the first one prints:

```sh
gh run list --workflow release.yml --branch v0.8.0 --json databaseId,status,conclusion,url
gh run watch <databaseId> --exit-status
```

**Check it afterwards.** The digest must be the one above, and both smoke tests must end with `Smoke test passed`:

```sh
(
  set -e
  export DOCKER_CONFIG="$(cygpath -m "$(mktemp -d)")"
  image=ghcr.io/hendrikwhansen/sambadrome:0.8.0
  docker buildx imagetools inspect "$image" --format '{{.Manifest.Digest}}'
  docker buildx imagetools inspect "$image" | grep 'Platform:'
  docker pull --platform linux/amd64 "$image"
  docker pull --platform linux/arm64 "$image"
  sh test/smoke-test.sh "$image" linux/amd64
  sh test/smoke-test.sh "$image" linux/arm64
)
```

**Then** change `0.7.1` to `0.8.0` in `README.md`, "Using a fixed version".

**What v0.8.0 has:** epic 12 (several storages), epic 13 (Time Machine as a setting on any share, also without a limit, and SMB 2.0.2) and tasks 04.10 to 04.12 (delete a share's files with the share). A version from before 0.8 refuses a `config.json` that uses `storage` or `timeMachine`.

The checks by hand in epics 12 and 13 are still to do.

[note] Recorded, awaiting commit.

## Task 13.10

- [note] `rootfs/usr/local/bin/smbctl`, which runs as root, was changed: `share-setaside` renames with `s6-rename` (in the image already, from s6-portable-utils) and not with `mv`, so it never copies and deletes. The commit message must call this out.
- [assumption] The doubled audit warning (04.11 F1) is left out in `src/routes/changes.ts`, not in `src/routes/shares.ts`: that is where the second one is added.
- [assumption] The dashboard asks for each disk's free space as soon as that disk's folders have been looked at, through a new optional callback of `listStorages`, so one disk still gets one question at a time.
[closed by the orchestrator] F1: the summaries of epic 11, epic 12 and tasks 04.10 to 04.12 at the top still list the 13 findings closed in 13.10 as open (tasks/owner-notes.md)
[closed by the orchestrator] F2: the list of the skarnet suite does not name `s6-portable-utils`, which `smbctl` now uses directly (THIRD_PARTY_NOTICES.md)
[note] Recorded, awaiting commit.

## Task 13.11

- [note] Known: here `redirect_dir` is `N` (kernel 6.18, WSL2). With the new test's overlay and `redirect_dir=off`, `s6-rename` of the lower folder gives "Cross-device link". With `redirect_dir=on` the same test fails with "and so were its files", and so does `off` with the old `mv` line, mounted over `smbctl`. Not verified: that GitHub's runner has `redirect_dir` on. The test sets the option itself, so it does not depend on that. `smbctl` is unchanged.
- [note] The first run of `delete-files.test.ts` after the change failed in the older `share-setaside` tests with `service "samba" is not running`. The cause was not captured. Later runs passed.
- [note] CI passed on fc98434, also this test: https://github.com/hendrikwhansen/sambadrome/actions/runs/51844342085.
[note] Recorded, awaiting commit.

## Task 10.1

- [note] Checked locally: actionlint 1.7.12 on both workflows, equal digests from the build and Skopeo, both smoke tests and the integration tests (384) against `sambadrome:ci`, and every pinned commit against its tag with `git ls-remote`. The workflow has not run on GitHub (10.6).
- [assumption] The job `test` turns on Docker's containerd image store itself (merged into `/etc/docker/daemon.json`), a step that the plan's `ci.yml` does not have: `docker load` of two architectures fails in the classic store, and a runner image may go back to it (actions/runner-images#15607). Tried in `docker:29-dind`: the load fails before the step and works after it.
[note] Recorded, awaiting commit.

## Task 10.2

- [note] Checked locally: actionlint, every pinned commit against its tag, and both SBOMs from a local build (SPDX 2.3, 2.6 MB, with samba-server) with Syft 1.58.0. The pinned download-syft v0.24.4 fetches Syft 1.57.2 in CI, which was not tried. Signing has not run on GitHub (10.6).
- [note] The reviewer tried Syft 1.57.2, the version that CI fetches, on a local two-architecture archive: both SBOMs are right (SPDX 2.3, 2.6 MB, with samba-server).
- [open low] F1: "Every published image has signed attestations" is not true for the versions 0.6.0 to 0.8.0, which have none (README.md). Fixed after the run, at the owner's request.
- [note] Recorded, awaiting commit.

## Task 10.3

- [assumption] The job `github-release` turns on Docker's containerd image store with the same step as the job `test` of `ci.yml`, which the plan's exact `release.yml` does not have: in the classic store, `docker create` of the second architecture of one digest fails (tried in `docker:29-dind` on 0.8.0), and a runner image may go back to it (actions/runner-images#15607).
- [note] Recorded, awaiting commit.

## Task 10.4

- [assumption] The job `prepare` turns on Docker's containerd image store with the same step as `ci.yml` and `release.yml`, which the plan's exact `update.yml` does not have: it loads and reads images with two architectures, which the classic store cannot (see 10.1 and 10.3).
- [assumption] Both jobs in `release.yml` got `!cancelled()` in their `if` (and `github-release` also `needs.publish.result == 'success'`), which the plan does not have: in a run that only finishes a release, `update` is skipped, and GitHub's implicit `success()` in a called workflow is reported to take that into account (actions/runner#2205, from memory, not checked here), so that the GitHub Release would never be created.
- [note] Checked locally: actionlint on the three workflows, lint, typecheck, unit tests (1050 passed, 2 skipped) and step 7 of the plan (npm changed `@fastify/rate-limit` and `ip-address`; with the lock file from `main` nothing to release). Nothing has run on GitHub (10.6).
- [note] Recorded, awaiting commit.

## Task 10.5

- [open low] F1: the README says that CI checks the major version of `@types/node`, but no test does (README.md). Fixed after the run, at the owner's request.
- [note] Recorded, awaiting commit.

## Task 10.6

- [note] Recorded, awaiting commit.

## Task 10.7

- [note] The quick start was followed up to the setup page on Docker Desktop on Windows (not a clean Linux machine), with `LAN_IP=127.0.0.1`, port 1445 instead of 445, the local copies of the two example files and the `edge` image. Both `curl` addresses answered 200.
- [note] Recorded, awaiting commit.

## Task 10.8

- [assumption] `docs/security.md` differs from the plan's text in two sentences, to match the workflows: `release.yml` can also write to the registry (it gives the version tags), and `gh attestation verify` only checks the SBOMs with `--predicate-type https://spdx.dev/Document/v2.3` (from memory, not run: no version with attestations is released yet).
- [assumption] `THIRD_PARTY_NOTICES.md` also differs from the plan: the Samba row covers Samba's libraries, which are GPL-3.0-or-later and LGPL-3.0-or-later, and utmps is in the s6 row. The licenses are those that the Alpine and npm metadata of a local build state.
- [assumption] The repository layout in VISION.md also got `test/info-plists.ts`, which was missing.
- [open low] F1: the sentence that the npm packages have their license texts in `/app/node_modules` is not true for `abstract-logging`, which has no license file (THIRD_PARTY_NOTICES.md). Fixed after the run, at the owner's request.
- [note] Recorded, awaiting commit.

## Task 10.9

- [note] v1.0.0 checked: `1.0.0`, `1.0`, `1` and `latest` are `sha256:3bfdced8…`, the image of 09bef40; anonymous pulls and both smoke tests passed; `gh attestation verify` passed for the provenance and both SBOMs. No daily update has run on `main` yet, so those items in epic 10 (also the daily scan and Dependabot) are left open.
- [assumption] Also removed "from 0.8.0" about other storages in `docs/time-machine.md`, which the plan does not name: every version from 1.0 has it.
- [note] Recorded, awaiting commit.

# 07 Hardening — task overview

Source: `docs/epics/07-hardening.md`
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [07.1](07.1-replace-sudo.md) | Replace sudo with a root service | – | `webui` reaches `smbctl` over a Unix socket, and no program in the image has a setuid bit (D1). |
| [07.2](07.2-container-privileges.md) | Drop capabilities | 07.1 | Both compose examples run with `cap_drop: [ALL]`, the needed `cap_add` and `no-new-privileges` (D1), and the tests use and compare the same settings. |
| [07.3](07.3-clean-shutdown.md) | Clean shutdown | – | A plain `docker stop` gives exit code 0, also with open connections. |
| [07.4](07.4-health-check.md) | Health check | – | Docker shows whether `smbd` and the web UI answer, also with `LAN_IP`, `WEBUI_ADDRESS` and `WEBUI_PORT`. |
| [07.5](07.5-review-root-scripts.md) | Review the root scripts | 07.1, 07.2, 07.4 | Every finding in the scripts that run as root is fixed or recorded as accepted in the new `docs/security.md`. |
| [07.6](07.6-input-tests-in-code.md) | Difficult values in the code | – | One shared table goes through the schemas, the web UI and the CLI, a test forbids shells, and the CSP loses `data:`. |
| [07.7](07.7-input-tests-in-the-container.md) | Difficult values in the container | 07.1, 07.5, 07.6 | The same table goes through the web UI, the CLI, `config.json` and `smbctl` to the real Samba, passwords included. |
| [07.8](07.8-ci-checks.md) | Security checks in CI | 07.1 | CI fails on high and critical vulnerabilities in the image (Grype, D3) and the production npm packages, and on ShellCheck findings. |
| [07.9](07.9-threat-model-and-docs.md) | Threat model and documents | 07.1–07.8 | `docs/security.md` is complete, also on the read-only file system (D2), and all documents match the code. |
| [07.10](07.10-upgrade-base-packages.md) | Upgrade the packages of the base image | 07.8, 07.9 | The image gets Alpine's fixes for the packages of the base image, so the scan passes and `edge` is published again. |
| [07.11](07.11-anonymous-smb-sessions.md) | Refuse anonymous SMB sessions | 07.5, 07.9, 07.10 | A client without a valid login gets no user names, shares or account details from SMB. |
| [07.12](07.12-open-low-findings.md) | Fix the open low findings of epic 07 | 07.10, 07.11 | The seven low findings that were left open are closed. |

What runs as root is changed in 07.1 (the new service, `sudo` removed), 07.2 (`init-samba`), 07.4 (the new health check script) and 07.5 (`smbctl` refuses a NUL byte in a password, and fixes from the review if there are any). 07.11 adds a line to the `[global]` section that `smbctl` expects. The commit messages must call this out.

The code of 07.1–07.8 was tried in a prototype outside the repository (Docker Desktop, Engine 29.10.1, `linux/amd64`). Lint, typecheck, the unit tests, `check:pages`, the smoke test, ShellCheck and all 225 integration tests passed there. actionlint finds nothing in the new `ci.yml`. After the first review, the changed tests of 07.2, 07.4 and 07.6 were run again and passed. Not tried: arm64, the workflow on GitHub, and a real Linux host network.

## Decisions

- D1: Should `sudo` be replaced with a small root service inside the container that only runs `smbctl`, and only for the web process's own user? → Replace sudo. `sudo` and its rule leave the image, and both compose examples get `no-new-privileges`.
- D2: Should the container's own file system be read-only in v1.0? → Leave it out of v1.0. No code for it; `docs/security.md` says that it is not supported and why.
- D3: Which image scanner, and when should the build fail? → Grype, failing on high and critical findings that have a fix.
- D4: Should the image also be scanned on a schedule? → Wait for epic 08. Only pushes and pull requests are scanned now.

## Open risk

The image has been scanned in CI since 07.8. The first scan (run 51107470959, commit 1a42eda) failed on `busybox`, `busybox-binsh` and `ssl_client` 1.38.0-r9 from `alpine:3.25`: CVE-2026-124747, CVE-2026-38755 and CVE-2026-38753 (high) and CVE-2025-60876 (medium), all fixed by r13. 07.10 fixed this by upgrading the base image's packages in the build, and the scan passes since 40394d4 (run 51116623362).

A new high or critical vulnerability with a fix can stop it again: `edge` is then not published until the package is updated or an exception with a reason is added to `.grype.yaml`. There is no scheduled scan (D4), so it is first seen at the next push or pull request.

## Assumptions

Privileges:

- The socket service lets only user ID 64000 in. The CLI already runs as `webui`, and root in the container can run `smbctl` directly.
- When the service cannot be reached, the web UI and the CLI say so in one message, whatever the reason is. It replaces the messages about `sudo` and `no-new-privileges`.
- `NET_BIND_SERVICE` is only in the discovery example, because the epic asks for the smallest set for each one. Docker before 20.10 and some other container engines may need it with the ordinary setup too. A comment says so.
- `SYS_CHROOT` is in the discovery example, because its default is `DISCOVERY: "all"`. A comment says that `wsd` does not need it. Running Avahi without its own chroot instead would weaken Avahi.
- `init-samba` is changed so that the capability `FSETID` is not needed.
- A `compose.yaml` from before keeps working without the new settings. The README says how to add them.
- The smoke test also uses the privileges of the example, so that arm64 is covered.

Shutdown and health check:

- s6-overlay waits 1 second instead of 3 after the services have stopped, and the web UI closes connections that are still open 1 second after the stop began. The compose examples get no `stop_grace_period`.
- The health check asks for a static file, so it says that the web UI answers, not that a login works. With a damaged `admin.json` the container is healthy, and the web UI shows its own message. It runs every 30 seconds and gives up after 3 failures.

Review:

- The accepted risks are listed in 07.5. The owner should read them. The most important ones:
  - A web process that has been taken over can use every subcommand of `smbctl`.
  - Without `smbctl`, it can read the files in the shares that others may read, change everything in `/data/config` including the audit log, and see passwords that are typed into the web UI.
  - A link that is put in place of a share folder on the host is followed.
- Beyond the findings listed in 07.5, those that let `webui` or an SMB user become root, reach files outside `/shares`, add settings to `smb.conf` or read passwords are always fixed. Others are recorded.

Difficult values:

- What each field must do with a value is written by hand in the table, so that a mistake in a schema fails the test.
- "Every field" means every name and text field that can reach `smbctl`. The admin password, the setup token and the filter of the audit log never do, so they are left out.
- Every value goes through the web UI and the CLI in the unit tests. In the container, the CLI gets one value in three, because each call takes a third of a second. All values go through the web UI and `smbctl` there.
- `smbctl apply` accepts a few values that Node refuses, such as very long comments. They cannot add a line, so it is not made stricter.
- The integration tests take about a minute longer.

CI:

- `npm audit --omit=dev --audit-level=high` uses the same severity as D3. It cannot leave out findings without a fix, so such a finding stops the build.
- Only the scan action is pinned by commit now, because D3 adds it. The other actions wait for epic 08.
- `image` waits for `scan`, so a failed scan also skips the integration tests in that run.
- The scan covers amd64 only: arm64 has the same versions of the Alpine packages.
- ShellCheck runs from its Docker image with a fixed version, so CI and a local run agree. It also checks the scripts in `test/`.
- No new npm dependency.

Before the run: `docs/epics/07-hardening.md` has uncommitted changes from the preparation of the epic. The tasks build on them, so they should be committed first, together with these task files.

---
id: "05"
title: Status and audit log
milestone: v0.3
depends_on: ["04"]
status: planned
---

# 05 Status and audit log

## Goal

Show the administrator what is going on and what has been changed. After this epic, the dashboard shows whether Samba is running and who is connected. Every change and every login is written to an audit log that can be read in the UI. Errors from Samba are explained in plain words in both the web UI and the CLI.

## Starting point

What epics 02–04 left for this epic:

- `smbctl status` exists and returns `smbstatus --json`, but the `Smbctl` class in `src/samba/smbctl.ts` has no method for it, and nothing shows the result. `smbstatus` alone does not say whether `smbd` is running. `smbctl` already has a `smbd_running` check, which `apply` uses.
- The dashboard (`src/routes/dashboard.ts`) only counts shares and users.
- Every change made in the web UI writes one line to the container's log (`request.log.info(done)` in `src/routes/changes.ts`), and so do login, failed login, setup and a changed admin password. The CLI writes nothing to any log. There is no audit log.
- Errors from `smbctl` and `testparm` are shown word for word: in the web UI after "The change was not made.", and in the CLI after `error:`.
- Every request from the logged-in administrator calls `request.session.touch()` in the `onRequest` hook in `src/auth/session.ts`, which starts the idle time over.

## Scope

- **Status on the dashboard:**
  - Whether `smbd` is running, and the Samba version.
  - Active connections (user, client address, protocol version, encryption, share and since when) and open files (share, file, user), from `smbctl status`.
  - When `smbd` is not running or `smbctl status` fails, the dashboard says so in plain words, and the rest of the page still works.
  - The status part is refreshed with htmx every 10 seconds while the page is open. These requests must not call `session.touch()`. Otherwise the idle limit never applies while the page is open. They still require a valid session, and an expired session sends the browser to the login page.
- **Audit log:**
  - JSON Lines in `/data/config/audit.log`, one line per action: time (UTC, ISO 8601), actor, source (web UI or CLI), client address for the web UI, action, target, result and an error message if any. Never passwords, password hashes, setup tokens, session IDs or CSRF tokens.
  - Logged: every change from the web UI and the CLI (users, shares, access), also one that failed and was rolled back. Login, failed login, logout, completed setup, a wrong setup token, a changed admin password, a refused admin password change and `reset-admin`.
  - The web UI and the CLI are two processes that write to the same file. Lines must never be mixed, cut or lost when both write at once, also while the file is rotated.
  - The file is rotated by size and the oldest entries are deleted. The limit is set with an environment variable, validated like the other settings in `src/settings.ts`. The CLI uses the same limit.
  - The audit log comes in addition to the lines in the container's log, which stay.
- **Audit log page:** a page in the menu with the newest entries first, paging and a filter by action and by target. It reads the rotated file too, and works without JavaScript.
- **Better error messages:** known errors from `smbctl`, `testparm` and `smbpasswd` are translated into plain messages that say what went wrong and what to do. Examples: `testparm` refused the configuration, `smbd` did not reload, a name is taken by another account in the container, `sudo` refused `smbctl`. The translation lives in one place and is used by both the web UI and the CLI. Unknown errors show the original text. The original text is always kept in the container's log and in the audit entry.
- **Tests:**
  - Unit tests for audit entries, rotation and two writers at once, with a check that a known password and setup token never appear in the audit log or the container's log.
  - Unit tests for the error translation, including an unknown error.
  - Route tests for the status part (also when `smbd` is not running, and that refreshing does not keep the session alive) and for the audit log page with paging and filters.
  - An integration test where a connected `smbclient` shows up in the status, and one where a change made with the CLI shows up on the audit log page.

## Out of scope

- Statistics over time, graphs and notifications.
- Sending logs to external systems. The container's log is enough for that.
- Editing, deleting or exporting audit entries from the UI.
- SQLite. The audit log is a file that is only appended to (see "Storage" under "Tech stack" in VISION.md).

## Done when

- [x] The dashboard shows `smbd` status, version, connections and open files, refreshes them, and says so plainly when `smbd` is not running.
- [x] Refreshing the status does not stop the session from expiring after the idle limit.
- [x] Every change from the UI and the CLI, every login attempt and `reset-admin` produce exactly one audit entry.
- [x] No audit entry or log line contains a password or a setup token (except the line that announces the setup token), which tests confirm.
- [x] The audit log is rotated when it reaches its limit, and two processes writing at once never damage it.
- [x] The audit log can be read, paged and filtered in the UI.
- [x] Known errors from Samba are shown as plain messages in the web UI and the CLI. Unknown errors show the original text.
- [x] VISION.md, the README and CLAUDE.md describe the status, the audit log and the new environment variable.
- [ ] Tests pass in CI. (Passes locally. CI has not run yet.)

## Questions to settle when planning

- Size of the audit log: settled, rotated at `AUDIT_LOG_MAX_MB` (default 10), and one old file, `audit.log.1`, is kept.
- How `smbctl status` tells whether `smbd` runs: settled, it checks `smbd_running` and `smbcontrol smbd ping` first and otherwise exits with code 4 and `smbd is not running`.
- Refused attempts: settled, not logged. Only changes that reached Samba, whether they succeeded or failed, and every login and setup attempt whose password or token was checked. Attempts refused by the rate limit are not logged.
- Actor of a CLI command: settled, `cli` with source `cli`, and `admin` with source `web` for the web UI.
- An audit entry that cannot be written: settled, the change stays made, the failure goes to the container's log, the web UI shows a warning, and the CLI prints `warning: …` and exits with 0.
- `posh-samba status`: settled, yes, with the same data as the dashboard as plain text. Exit code 1 when `smbd` does not run.
- Time zone: settled, stored in UTC and shown in the container's `TZ` as `2026-12-21 14:03:05`, UTC when `TZ` is not set.
- Disconnecting a client: settled, not in v1.
- Samba's original error text: settled, shown under the plain message as details (a closed "Details" element in the web UI, `detail: …` in the CLI), and kept in the container's log and in the audit entry.

## References

- VISION.md: "Features in v1" (Status, Administration), "Example: creating a share" (step 7), "Security" (Audit log), "Deployment" (the `./config` volume).
- Epic 03: sessions, the setup token in the log, `reset-admin`.
- Epic 04 and `tasks/04-overview.md`: error messages shown word for word, and one log line per change.

# 05 Status and audit log — task overview

Source: `docs/epics/05-status-and-audit-log.md`
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [05.1](05.1-error-messages.md) | Plain error messages | – | Known errors from `smbctl`, `sudo`, `testparm` and `smbpasswd` are translated in one place and shown plainly in the web UI and the CLI, with the original as details (D10). |
| [05.2](05.2-samba-status.md) | Samba status from smbctl | 05.1 | `smbctl status` exits with 4 when `smbd` is not running (D2, a called-out `smbctl` change), `smbstatus --json` is parsed into connections and open files, and `posh-samba status` prints them (D7), with times in `TZ` (D8). |
| [05.3](05.3-dashboard-status.md) | Status on the dashboard | 05.2 | The dashboard shows the status and refreshes it every 10 seconds with htmx from a route that does not renew the session, and says plainly when `smbd` is down (D9: read only). |
| [05.4](05.4-audit-log-store.md) | Audit log file | – | `src/audit/audit-log.ts` appends JSON Lines under its own lock, rotates to `audit.log.1` at `AUDIT_LOG_MAX_MB` (D1), and reads both files newest first. |
| [05.5](05.5-audit-changes.md) | Audit entries for changes | 05.1, 05.4 | Every change from the web UI and the CLI that reached Samba writes exactly one entry (D3, D5), and a failed write leaves the change made with a warning (D6). |
| [05.6](05.6-audit-logins.md) | Audit entries for logins and the admin account | 05.5 | Login, failed login, logout, setup, the admin password and `reset-admin` write one entry each, rate-limited attempts none (D4), and tests show no password or token is ever written. |
| [05.7](05.7-audit-log-page.md) | Audit log page | 05.2, 05.5, 05.6 | `/audit` lists the entries of both files newest first, 50 per page, with a filter by action and target, without JavaScript and with times in `TZ` (D1, D8). |
| [05.8](05.8-end-to-end-and-docs.md) | End-to-end tests and documentation | 05.3, 05.6, 05.7 | Integration tests with a real `smbclient`, a stopped `smbd` and a CLI change on the audit page; README, VISION.md, CLAUDE.md and the epic are brought up to date. |
| [05.9](05.9-open-low-findings.md) | Fix the open low findings of epic 05 | 05.8 | The eight low findings left open in 05.1 to 05.7: both originals of a failed undo, encryption of a client, the open "Details", and smaller faults in the audit log, the page navigation and the tests. |

## Decisions

- D1: How large may the audit log grow before it is rotated, and how many old files are kept? → 10 MB, one old file: `audit.log` is renamed to `audit.log.1` when it would pass 10 MB, and the older `audit.log.1` is deleted. The audit log page reads both files.
- D2: How should posh-samba tell whether `smbd` is running? → smbctl checks: `smbctl status` first checks that `smbd` runs and answers `smbcontrol smbd ping`, and otherwise exits with a new exit code 4 and the fixed message "smbd is not running". No new command, no sudoers change.
- D3: Should a change that is refused before it reaches Samba get an audit entry? → No: only changes that reached Samba are logged (succeeded, or failed and rolled back), plus every login and setup attempt.
- D4: Should an attempt refused by the rate limit get an audit entry? → No: only attempts whose password or token was checked are logged.
- D5: Who is recorded as the actor of a CLI command? → `cli`: actor `cli` and source `cli`; web UI entries have actor `admin` and source `web`.
- D6: What happens when an audit entry cannot be written? → The change or login stays made. The failure goes to the container's log, the web UI shows a warning on the next page, and the CLI prints `warning: …` on stderr with exit code 0.
- D7: Should the CLI get `posh-samba status`? → Yes: it prints whether `smbd` runs, the Samba version, and tables of connections and open files. Exit code 0 when `smbd` runs, 1 when it does not or the status cannot be read.
- D8: In which time zone are times shown? → The container's `TZ`, formatted `2026-12-21 14:03:05`; UTC when `TZ` is not set. The file always stores UTC.
- D9: Should the administrator be able to disconnect a client from the dashboard? → Not in v1: the status only shows.
- D10: Where is the original Samba error text shown? → Also as details: the web UI shows it under the plain message in a closed "Details" element (works without JavaScript), the CLI prints `detail: …` on stderr. It is also kept in the container's log (web UI) and in the audit entry.

## Assumptions

Error messages (05.1):

- The translation happens in `Smbctl.#smbctl`, the one point every smbctl error passes, so the web UI, the CLI and startup all get it, also inside the texts the service layer wraps around an smbctl error. The original is found through the error's `cause`.
- The list of translated errors is fixed in the task (12 rules). Errors that are already plain, such as `'alice' has no Samba password. Set one first` or a folder that is a symbolic link, are shown as they are.
- The web UI logs the original as a field `original` on the warning line.

Status (05.2, 05.3):

- When `smbd` is down, no Samba version is shown: `smbctl status` stops before `smbstatus`, and no second command is run just for the version.
- Unknown or missing fields in `smbstatus --json` are shown as `unknown`, and output that cannot be parsed is reported as "Samba's status could not be read", so a newer Samba does not break the dashboard.
- The user of an open file comes from the session with the same process ID, because `uid` is always that of `shareowner` (`force user`). Its share comes from the folder in `config.json`.
- When `smbd` is not running, `posh-samba status` prints `error: smbd is not running. …` on stderr with exit code 1, like any failed command.
- `posh-samba status` is a command of one word, like `reset-admin`.
- Times are formatted from the `Date` local getters, not `Intl`, so they do not depend on ICU data in Alpine's `nodejs`.
- `GET /status` uses a new route option `touch: false` and a new `reply.part()` that writes nothing to the session. Its successful answers are not written to the request log, so an open dashboard does not add a line every 10 seconds.
- A failure to read the status is logged as a warning at every refresh; "smbd is not running" is not logged.

Audit log (05.4–05.7):

- **Entry format** (a file format, worth a look): one JSON object per line with the keys `time` (UTC ISO 8601 with milliseconds), `actor`, `source`, `address` (web only), `action`, `target`, `level` (only `access.grant`), `result` (`ok`/`failed`), `error` (only when failed), `original` (only when it differs from `error`), in that order. Example: `{"time":"2026-12-21T13:03:05.123Z","actor":"admin","source":"web","address":"192.168.1.50","action":"access.grant","target":"Data/alice","level":"rw","result":"ok"}`.
- **Action names** follow the CLI: `user.add`, `user.passwd`, `user.enable`, `user.disable`, `user.del`, `share.add`, `share.edit`, `share.del`, `access.grant`, `access.revoke`, and `login`, `logout`, `setup`, `admin.passwd`, `admin.reset`. The target is the user or share name, `<share>/<user>` for access, and `admin` for the admin actions. A failed login is `login` with `result: failed` and `error: wrong password`; its actor is still `admin`, and the address says who tried.
- **"Reached Samba" (D3)** means the change succeeded, or failed with a `SmbctlError`, a `ConfigError` or a `ServiceError` with code `failed`. Codes `invalid`, `conflict`, `stale`, `busy`, `not-found` and CLI usage errors are not logged. A `ConfigError` from loading a missing, unreadable or invalid `config.json` before any smbctl call also counts and gives a `failed` entry: it is a server fault, not a refusal of the administrator's input, and the entry records that the change was tried and why it failed.
- **"Checked" (D4)** means the password or token was compared. A 422, a 429, a CSRF failure, a login while there is no `admin.json`, and a setup or password change that throws are not logged.
- **The warning (D6)** is a notice `audit-failed` with the text `the audit log could not be written: <reason>`. In the web UI it is shown when the person is logged in afterwards (changes, login, setup, admin password changed or refused). After a failed login, a wrong setup token or a logout it only goes to the container's log, because telling an anonymous visitor that the audit log is broken would help an attacker more than the administrator. The CLI cannot write to the container's log, so it only prints the warning.
- `reset-admin` writes `admin.reset` with `ok` also when there was no password to delete.
- **Files:** `/data/config/audit.log` with mode `0640` like `config.json`, so `PGID` can read it on the host, and `audit.log.1`. `init-samba` puts back owner `webui:PGID` and mode `0640` on both at every start, like it does for `config.json`, so a changed `PGID` or a restored `./config` folder works again. Rotation happens before an append that would take the file over the limit; one entry larger than the limit is still written. Only a regular file is rotated, so a folder or other object at that path is never moved, and the append fails on it.
- **Lock:** a second `FileLock` named `audit` in `/run/posh-samba`, separate from the configuration lock, so a login never waits for a slow `smbctl`. Writers open, append and close inside the lock and keep no handle, so the two processes never mix lines and rotation never races, also on Windows. Reading also takes the lock. A lock timeout gives `the audit log is locked by another process` when writing and reading alike; on the audit log page it ends in the generic error page (500).
- **Variable:** `AUDIT_LOG_MAX_MB`, a whole number from 1 to 1024 in MiB, default 10 (D1), validated with the other settings, so startup refuses an invalid value. The CLI reads the same variable from the container's environment.
- **Audit log page:** `/audit`, "Audit log" in the menu after "Users", 50 entries per page. It reads both files on every request and keeps no index; with 10 MB that is roughly 100 000 lines. The action filter is a list of the action names; the target filter matches any part of the target without regard to case. Invalid query values fall back to all actions and page 1, and a page past the end shows the last page.
- The existing log lines stay unchanged. A `logout` line is added, so the container's log and the audit log match.
- No new dependency is needed.

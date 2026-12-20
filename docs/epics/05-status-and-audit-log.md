---
id: "05"
title: Status and audit log
milestone: v0.3
depends_on: ["04"]
status: planned
---

# 05 Status and audit log

## Goal

Show the administrator what is going on, and what has been changed. After this epic, the dashboard shows whether Samba is running and who is connected, every change is written to an audit log that can be read in the UI, and errors are explained in plain words.

## Scope

- **Status on the dashboard:**
  - Whether `smbd` is running, and the Samba version.
  - Active connections (user, client address, protocol version, share) and open files, from `smbctl status` (`smbstatus --json`).
  - The status is refreshed with htmx every 10 seconds while the page is open. These requests must not call `session.touch()`. Otherwise the idle limit never applies while the page is open.
- **Audit log:**
  - JSON Lines in `/data/config/audit.log`, one line per action: time, actor, action, target, result and an error message if any. Never passwords.
  - Every action from the web UI, the CLI and `reset-admin` is logged, together with logins, failed logins and completed setup.
  - The file is rotated by size and the oldest entries are deleted. The limit can be set with an environment variable.
- **Audit log page:** the newest entries first, with paging and a filter by action type and target.
- **Better error messages:** known errors from `smbctl`, `testparm` and `smbpasswd` are translated into plain messages that say what went wrong and what to do. Unknown errors show the original text.
- **Tests:**
  - Unit tests for audit entries and rotation, with a check that passwords never appear.
  - Route tests for the status page and the audit log page.
  - An integration test where `smbclient` is connected and shows up in the status.

## Out of scope

- Statistics over time, graphs and notifications.
- Sending logs to external systems. The container's stdout logs are enough for that.
- SQLite. The audit log is a file only written to at the end (see "Storage" in VISION.md).

## Done when

- [ ] The dashboard shows `smbd` status, version, connections and open files, and refreshes them.
- [ ] Every change from the UI, the CLI and `reset-admin`, and every login attempt, produces exactly one audit entry.
- [ ] No audit entry or log line contains a password or a setup token (except the line that announces the setup token), which tests confirm.
- [ ] The audit log is rotated when it reaches its limit.
- [ ] The audit log can be read and filtered in the UI.
- [ ] Tests pass in CI.

## Questions to settle when planning

- How long should the audit log be kept by default (size or number of entries)? (Recommendation: 10 MB.)
- Should the administrator be able to disconnect a client from the status page? (Recommendation: not in v1.)

## References

- VISION.md: "Features in v1" (Status, Administration), "Security" (Audit log).

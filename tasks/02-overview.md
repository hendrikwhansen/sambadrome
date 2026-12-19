# 02 Samba engine and CLI — task overview

Source: `docs/epics/02-samba-engine-and-cli.md`
Context files: `VISION.md`, `CLAUDE.md`, `tasks/01-overview.md`, `tasks/owner-notes.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [02.1](02.1-config-model-and-store.md) | Configuration model and store | – | zod schemas for `config.json` version 1 with all rules for names, folders and comments, atomic reading and writing, and clear errors for a file that cannot be used (D4). |
| [02.2](02.2-smb-conf-renderer.md) | smb.conf renderer | 02.1 | A pure function from configuration to `smb.conf` text that denies everyone on a share without an access list. |
| [02.3](02.3-startup-from-config.md) | Start Samba from config.json | 02.1, 02.2 | Node code, `webui`, `shareowner`, `sudo` and `smbctl` (`apply`, `sync-users`) in the image, and `init-samba`, which sets up the folders (D6) and generates `smb.conf` before `smbd` starts, or stops the container (D4). |
| [02.4](02.4-integration-test-harness.md) | Integration test harness and CI | 02.3 | `npm run test:integration` starts the real image with a client container, tests startup and the two first `smbctl` commands, and runs in CI. |
| [02.5](02.5-smbctl-users.md) | smbctl commands for users | 02.4 | `user-add`, `user-passwd`, `user-enable`, `user-disable`, `user-disconnect` (D1) and `user-del` (D3), tested with open client connections. |
| [02.6](02.6-smbctl-shares-and-status.md) | smbctl commands for shares and status | 02.5 | `share-mkdir` (D2), `share-disconnect` (D1) and `status`, tested with existing folders, links and open connections. |
| [02.7](02.7-service-layer-users.md) | Service layer: users | 02.5 | Functions to add, change password, enable, disable and delete users, with lock, undo, notices, password rules (D7) and disconnects (D1, D9). |
| [02.8](02.8-service-layer-shares.md) | Service layer: shares and access | 02.6, 02.7 | Functions to add, edit (D5) and delete shares and to grant and revoke access, with the folder warning (D2), disconnects (D1) and the note about more access (D8). |
| [02.9](02.9-cli.md) | The posh-samba CLI | 02.8 | `posh-samba user`, `share` and `access` through `docker exec`, with passwords from a prompt or stdin. |
| [02.10](02.10-end-to-end-and-docs.md) | End-to-end tests and documentation | 02.9 | Every integration test in the epic through the CLI, also with connected clients (D1, D8, D9), and README, VISION.md, CLAUDE.md and the epics brought up to date. |

## Decisions

- D1: When a user's access is removed or downgraded to read-only, or the user is disabled or deleted, should an already connected client be cut off right away? → Cut off that user. Only the affected user's connections are closed; everyone else stays connected. Deleting a share, or turning it read-only, closes connections to that share in the same way. This adds two root subcommands to `smbctl` beyond the epic, `user-disconnect <name>` and `share-disconnect <name>`, which the owner was told and chose.
- D2: What should happen when a share is created for a folder that already exists under `/shares` with another owner or other permissions? → Leave it and warn. The share is created, nothing on disk is changed, and the CLI shows a warning with the folder's owner and the `chown` command to run on the host.
- D3: When a user is deleted, should their Samba password be deleted right away or only be disabled? → Delete it right away.
- D4: What should the container do at startup if `config.json` exists but cannot be used (broken JSON, invalid content, newer version)? → Stop with an error. The container exits with a log message that names the file and the problem. Nothing is overwritten.
- D5: Can a share's name and folder be changed after it has been created? → Neither. `share edit` changes only comment, visible/hidden and read-only.
- D6: Who should own the `./config` folder on the host? → `webui` with group `PGID`. Owned by a fixed internal user ID (64000) with group `PGID` and no access for others.
- D7: Should posh-samba require a minimum length for SMB users' passwords? → Warn below 8. Passwords shorter than 8 characters are accepted with a warning, and empty ones are refused.
- D8: When a user is given more access (read to read/write, or a share is no longer read-only), should already connected clients be cut off so they reconnect with the new access? → Leave and tell. Nobody is cut off. The CLI prints a note that connected clients get the new access when they reconnect.
- D9: When a user's password is changed, should clients already connected as that user be cut off? → Cut off that user. The old password stops working everywhere at once.

## Assumptions

The code in the task files was written and run as a prototype during planning (Samba 4.23.14, Node 26.15, Docker 29.10, amd64; the image was also built and smoke-tested for arm64). It is in the tasks so that the worker does not have to rediscover how Samba, s6-overlay and `smbclient` behave. Three parts were changed after the plan review and have been run with unit tests on Windows only, with a fake `smbctl`: taking over a stale lock and applying an unchanged configuration (02.7, 02.8), and the folder in the `chown` and `chmod` commands (02.9). The integration tests cover the second one against the real Samba.

Security and correctness

- **`smbctl apply` only accepts the exact lines posh-samba writes**, in addition to `testparm`. `testparm` accepts settings that run commands as root, so without this, control over `smb.conf` would mean root. Epic 06 must extend the list.
- **The candidate `smb.conf` and the list of users go to `smbctl` on stdin**, not through files as VISION.md and the epic say. The documents are updated in 02.3.
- **A share without access denies everyone** (`valid users = shareowner`), but is still shown if it is visible. A literal reading of VISION.md would give an empty list, which lets every user in.
- **`smbctl` only touches accounts it created** (group `smbusers`, GID 64001).
- **`PUID` or `PGID` 0, values that are not numbers, and the reserved IDs 64000 and 64001 stop the container** with a clear error. The default is 1000/1000.
- **A share folder that is a symbolic link out of `/shares` is refused.** If such a link is made later by hand, the container stops at the next start and names the folder, instead of serving files from outside `/shares`.
- **`sudo`** is added from Alpine, as VISION.md says. Epic 07 decides whether it stays.

Data model

- **Share names and user names are unique without regard to case**, because SMB treats them that way. The spelling is kept as typed, and the CLI finds them in any case.
- **Reserved names** are compared without regard to case. For users they are the system accounts in the image, `webui` and `shareowner`.
- **Share path:** one or more folder names separated by `/`, with spaces and letters such as `æøå`. Not allowed: `/shares` itself, a leading or trailing `/`, `.` or `..`, spaces at the start or end of a folder name, control characters and `% " \ : * ? < > |`. At most 1024 bytes, and 255 per folder name.
- **Two shares may use the same or overlapping folders**, for example to give different people different access.
- **Comment:** at most 128 characters, no control characters, `%`, `"` or `\`, because Samba cannot escape them. May be empty.
- **Unknown fields in `config.json` are rejected**, and every user in an access list must exist.
- **No revision number yet.** Epic 04 adds it.

Behaviour

- **Share defaults:** the folder is the share's name as typed, no comment, visible, not read-only, no access.
- **At startup, a share folder that is missing is not created**, only logged as a warning. It may mean that a disk is not mounted.
- **A user in `config.json` without a Samba password** (for example after restoring only `./config`) is logged as a warning at startup. `user passwd` sets a new one. Passwords of users that are not in `config.json` stay in Samba's database, but those users cannot log in.
- **`config.json` decides at every start who exists and who is enabled**, so restoring an older `./config` cannot leave a removed or disabled user able to log in.
- **Changing `PUID`/`PGID` later** does not change the owner of existing files.
- **If creating a share fails after its folder was made**, the empty folder is left behind.
- **Cutting off a user closes all of that user's connections to the server**, also to shares the user still has access to, because Samba can only close a whole client or a whole share. Clients normally reconnect by themselves.
- **If a client cannot be disconnected**, the change stays in force, and a warning says that the client may keep its old access until it reconnects.
- **A command that changes nothing** succeeds and disconnects nobody. `share edit`, `access grant` and `access revoke` still send the configuration to Samba, so that running them again repairs a change that was interrupted halfway. A client that was connected during the interruption may keep its old access until it reconnects. `user passwd`, `user enable` and `user disable` always do all their work, and the first and last also disconnect the user again.
- **If creating or deleting a share or user is interrupted halfway**, running the command again may say that it already exists or does not exist. Restarting the container brings Samba in step with `config.json`.
- **If deleting a user fails halfway**, the user is put back in `config.json`, but the password may already be gone. The error asks the administrator to delete the user again.
- **The note about more access (D8) is shown whether or not anyone is connected**, and not for a user's first access to a share, which works at once.
- **Changing the password of a disabled user keeps the user disabled.**
- **The folder warning (D2) looks only at the share's own folder**, not at the files in it. It is shown when the owner or group differs from `PUID`/`PGID`, or when that user cannot use the folder, also because of a folder above it.
- **A new folder below an existing one that belongs to somebody else** is still created, owned by `PUID`/`PGID`.
- **Changes wait up to 10 seconds for each other**, and then fail with a message. A lock left by a command that was killed is taken over by the next one. If that one is also killed in the middle of taking over, changes are refused until the container is restarted, so that two changes can never overlap.
- **CLI:** plain text tables and no JSON output. Deleting does not ask for confirmation, so it works in scripts. Exit code 0 for success, also with warnings and notes, 1 for failure and 2 for wrong usage. `access grant` also changes an existing level.
- **Passwords:** one line, no control characters, at most 127 characters and 254 bytes, because Samba's tool fails on longer ones. The prompt asks twice without echo. From stdin, the first line is used.

Tests and CI

- **Integration tests run on amd64 only in CI.** arm64 is covered by the smoke test; a full run under QEMU would be slow.
- **The client container installs `samba-client` when it starts**, so the integration tests need internet access. No extra image has to be built or published.
- **The static `smb.conf` stays in the image** as a safe starting point without shares. A unit test keeps it equal to what the renderer and `smbctl` have.

## Not verifiable during the run

- That a Windows or macOS client can connect. The owner checks this by hand; `smbclient` covers Linux.
- That the workflow passes on GitHub. The repository has no remote yet, so the tests run locally and the workflow is checked with actionlint.

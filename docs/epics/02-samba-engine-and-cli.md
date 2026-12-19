---
id: "02"
title: Samba engine and CLI
milestone: v0.1
depends_on: ["01"]
status: planned
---

# 02 Samba engine and CLI

## Goal

Build the core that the web UI will later sit on: the configuration model, the generation of `smb.conf`, the privileged helper `smbctl`, and a service layer that applies changes safely and rolls them back on errors. A small CLI on top of the service layer makes posh-samba usable before the web UI exists: shares and users can be managed with `docker exec`. After this epic, posh-samba is a working Samba server with several shares and users that survives being recreated.

## Scope

- **Configuration model:**
  - zod schemas for `config.json` version 1 (shares, users, access), as in "Data model" in VISION.md.
  - Name validation: `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`, reserved names, comments without line breaks, and share paths relative to `/shares` without `..`.
- **Config store:** reads and writes `/data/config/config.json` atomically (temporary file, `fsync`, `rename`). Creates an empty configuration if none exists.
- **smb.conf renderer:** a pure function from configuration to `smb.conf` text, as in "From data model to smb.conf" in VISION.md, with unit tests that cover access lists, read-only shares and escaping.
- **`smbctl`** (`rootfs/usr/local/bin/smbctl`), with these subcommands. Each validates its arguments again:
  - `user-add`, `user-passwd` (password from stdin, also for a user whose Samba password is missing), `user-enable`, `user-disable`.
  - `user-disconnect <name>` – closes the user's open connections. It is new compared with VISION.md and approved by the owner: when access is removed or reduced, or a user is disabled, deleted or gets a new password, that user's connections must be closed at once.
  - `user-del` also deletes the Samba password and closes the connections.
  - `share-mkdir <path>` – creates the folder under `/shares` (and missing parents) owned by `shareowner`, mode 0775, and prints `created|exists <uid>:<gid> <mode> ok|no-access`. It never changes an existing folder and refuses files, symbolic links and `..`. This subcommand is new compared with VISION.md, because the unprivileged web process cannot create folders owned by `PUID`.
  - `share-disconnect <name>` – closes all open connections to a share, also one that has been removed from `smb.conf`. It is new compared with VISION.md and approved by the owner: deleting a share or making it read-only must cut off its clients.
  - `apply` – reads the candidate `smb.conf` from stdin, refuses every line that posh-samba does not write itself and every folder outside `/shares`, validates it with `testparm -s`, installs it and runs `smbcontrol smbd reload-config`. If a step fails, the old file stays in place.
  - `sync-users` – at startup: reads `<name> enabled|disabled` lines from stdin, recreates the Linux users, removes those that are no longer in `config.json`, and enables or disables the Samba accounts.
  - `status` – returns `smbstatus --json`.
- **Users and permissions in the image:**
  - The user `webui`, which runs Node.
  - The user and group `shareowner`, created at startup with `PUID`/`PGID`.
  - The sudoers rule `/etc/sudoers.d/webui`, which allows `webui` to run only `smbctl`.
- **s6 init step `init-samba`:** it runs `src/startup.ts` as `webui`: `sync-users`, then generate and apply `smb.conf`, then `smbd` starts.
- **Service layer** (`src/samba/`, `src/config/`): functions to add, change and remove users, shares and access. Each one validates, writes `config.json`, generates `smb.conf`, calls `smbctl` (with `execFile`, passwords via stdin) and rolls `config.json` back if a step fails. Deleting a user also removes it from every share's access list. Deleting a share never deletes data.
- **CLI `posh-samba`** inside the image, used as `docker exec -it posh-samba posh-samba <command>`:
  - `user list|add|passwd|enable|disable|del`. Passwords are read from a prompt or from stdin, never from arguments.
  - `share list|add|edit|del`. The folder in `share add` is given with `--path` and defaults to the share's name. `share edit` changes only the comment, visible/hidden and read-only.
  - `access grant|revoke`.
  - It is a thin layer over the service layer, which the web UI will reuse.
- **Volumes:** `/data/config`, `/var/lib/samba` and `/shares`, as in "Deployment" in VISION.md.
- **Integration tests** run against the real container with `smbclient`:
  - Create a user and a share with the CLI.
  - `put`, `ls` and `del` work for a user with `rw`. A user with `r` can read but not write.
  - Files on the host are owned by `PUID`/`PGID`.
  - After `docker compose down && docker compose up -d`, users, passwords and shares still work.
  - A change that `testparm` rejects leaves the old configuration running.

## Out of scope

- The web UI and admin login (epic 03). `reset-admin` comes with the authentication in epic 03, as a CLI command.
- `smbstatus` in the UI and the audit log (epic 05).
- Network discovery and host networking (epic 06).

## Done when

- [ ] Shares, users and access can be managed completely with the `posh-samba` CLI.
- [ ] A Windows, macOS or Linux client can connect to a share created with the CLI.
- [ ] All integration tests above pass in CI.
- [ ] No code path runs a shell with user input, and passwords never appear as command arguments or in logs.
- [ ] VISION.md describes the CLI and `share-mkdir`.

## Questions to settle when planning

- What should happen when a share is created for a folder that already exists with other owners or permissions? Leave it as it is, or `chown` it? (Recommendation: leave it as it is and show a warning.)
- Should `user-del` also delete the user's password from `passdb.tdb` right away, or only disable it? (Recommendation: delete.)

## References

- VISION.md: "Architecture", "Data model", "Security", "Deployment", "Migrating from dockurr/samba".
- CLAUDE.md: "Rules that must not be broken".

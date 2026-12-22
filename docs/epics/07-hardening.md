---
id: "07"
title: Hardening
milestone: v1.0
depends_on: ["04", "05", "06", "09"]
status: planned
---

# 07 Hardening

## Goal

Make Sambadrome safe to recommend to others before v1.0. The container gets as few privileges as possible, the privileged parts are reviewed, the security rules in CLAUDE.md are checked by tests, and the whole product is covered by an integration test suite that runs in CI with the setup that is documented.

## Starting point

Found in the code and by running the image of epic 09 (Samba 4.23.14, Docker 29.10.1) while writing this epic. The capability tests were short and used Docker's bridge network: a start with empty volumes, a user and a share made with the CLI, a write with `smbclient`, and disconnecting the user.

- **Capabilities:** the compose examples do not limit them, so the container has Docker's default set. With `cap_drop: [ALL]`, the results were:

  | Capability | Without it |
  |---|---|
  | `CHOWN`, `FOWNER` | The container stops: `init-samba` cannot set owners and modes. |
  | `SETUID`, `SETGID` | The container stops: `s6-setuidgid` cannot change user. |
  | `KILL` | The short test passes, but a stop with `-t 10` ends with exit code 137 instead of 0. |
  | `NET_BIND_SERVICE` | The short test passes, because Docker lets every process use low ports in a bridge network. That does not hold with host networking, where port 445 is expected to need it. Not tested. |
  | `DAC_OVERRIDE` | The short test passes. Not tested: a restart with existing volumes (`/data/config` belongs to `webui`) and shares with other owners. |
  | `SYS_CHROOT` | Only matters with mDNS: Avahi does not run without it. With it and the seven above, `DISCOVERY=all` starts both daemons. |

- **`no-new-privileges`:** the container stops at startup with a plain error, because `sudo` is blocked. `sudo` is used at startup too: `src/startup.ts` runs as `webui` and calls `smbctl sync-users` and `smbctl apply`, before any service has started.
- **Setuid programs in the image:** `sudo` and `s6-overlay-suexec`.
- **Read-only root filesystem:** with `tmpfs` on `/run` and `/tmp`, the container stops when `init-samba` changes `/etc/passwd`. It also writes `/etc/group`, `/etc/shadow` and `/etc/avahi/hosts`. `stage2-hook` writes under `/etc/s6-overlay`, and `smbctl` writes `/etc/samba/smb.conf` and adds and removes accounts while the container runs.
- **Shutdown:** a plain `docker stop` gives exit code 137 after 3.6 seconds, and `docker stop -t 10` gives 0 after 3.9 seconds. Samba itself is stopped cleanly within about a second (epic 01). No test looks at this.
- **Integration tests:** they already run on every push and pull request, on amd64, and cover much of the list under "Scope". They run with Docker's default privileges, not with a hardened setup.
- **Input tests:** `test/unit/config/schema.test.ts` and the `smbctl` integration tests have tables of refused names, folders and candidates. No test sends the same difficult values through every field, all the way to `smb.conf`.
- **CI** has no `npm audit`, image scan or ShellCheck. ShellCheck has only been run by hand. `npm audit --omit=dev` finds nothing today.
- **`HEALTHCHECK`:** there is none.
- **Content Security Policy:** `img-src` still allows `data:`, which was only needed by Pico CSS. Nothing in `public/app.css` or the templates uses it now.

## Scope

### Container privileges

- Find the smallest set of capabilities for each of the two compose examples, starting from the table above. Settle the cases that are not tested: host networking, a restart with existing volumes, and shares with other owners.
- `compose.example.yaml` and `compose.discovery.example.yaml` get `cap_drop: [ALL]` and the needed `cap_add`, with a comment that says what each one is for. The same in VISION.md ("Deployment") and the README, also in its reverse proxy examples.
- The integration tests run with the same settings as the examples, and a test fails when the two differ.
- Find out what a read-only root filesystem needs, and document it if it is chosen (see the questions).

### The privilege boundary

- Review `smbctl`, `init-samba`, `stage2-hook` and the sudoers rule as a whole. Findings are fixed here, or recorded in `docs/security.md` as accepted, with the reason.
- Decide whether `sudo` stays, and carry out the decision. The alternative is a small root service under s6 that runs `smbctl` for `webui` over a Unix socket. `s6-ipcserver` is already in the image and may do the job without new dependencies. Such a service must:
  - be ready before `init-samba` runs `startup.ts`, or startup must call `smbctl` in another way,
  - only accept `webui`, and only pass on the fixed subcommands of `smbctl`,
  - keep passwords on stdin, and pass back stdout, stderr and the exit code (3 and 4 have a meaning),
  - also work for the CLI, which runs as `webui` with `docker exec`.
- If `sudo` goes, so do the package, the sudoers rule and the messages about `sudo` in `src/samba/error-text.ts`. The compose examples then get `no-new-privileges`. CLAUDE.md, VISION.md and `THIRD_PARTY_NOTICES.md` are updated where they mention `sudo`.

### Input tests

- One shared table of difficult values: line breaks, other control characters, `..`, `/`, `%`, quotes, backslash, shell characters, a leading `-`, Unicode and very long values.
- They are sent through every name and text field in the web UI, the CLI, `config.json` and directly to `smbctl`. Each value is either refused with nothing changed, or stored so that `smb.conf` has exactly the expected lines.
- Passwords are included: they may hold most characters, and must reach Samba unchanged.
- A test that fails if the code in `src/` starts a command through a shell (`exec` or `shell: true`).

### Integration test suite

- Compare the tests with the success criteria in VISION.md and this list, and add only what is missing:
  - Create through the UI, then use the share with `smbclient`.
  - Restart and recreate the container.
  - Rejected configuration and rollback.
  - Setup mode and `reset-admin`.
  - Read-only users.
- New tests for the privileges, the health check and the shutdown below.

### Health check and shutdown

- **`HEALTHCHECK`** in the Dockerfile checks both `smbd` and the web UI. It asks the web UI on the address and port it listens on, because with `LAN_IP`, `WEBUI_ADDRESS` or `WEBUI_PORT` that is not `127.0.0.1:8080`. It writes nothing to the audit log and does not count as a login attempt. Docker only shows the result and does not restart an unhealthy container. The documentation says so.
- **Clean shutdown:** find out why a plain `docker stop` gives exit code 137, and fix it if it comes from the image. If it comes from Docker, document it. `smbd` must stop cleanly in both cases.

### Checks in CI

- `npm audit` for production dependencies.
- A scan of the built image for known vulnerabilities, before it is published. Severe findings fail the build. A finding that cannot be fixed yet can be excepted in a file in the repository, with a reason.
- ShellCheck on the scripts in `rootfs/`.

### Web UI

- Remove `data:` from `img-src` in the Content Security Policy.

### Threat model

- `docs/security.md`: what Sambadrome protects, against whom, and what it expects of the host, the network and the reverse proxy. It covers at least another machine on the LAN, an SMB user, a web process that has been taken over, and someone with access to Docker or the volumes. It says what each capability is for, and which risks are accepted.

## Out of scope

- TLS in the image (open question in VISION.md).
- Release, documentation for users, and `SECURITY.md` (epic 08).
- Scheduled rebuilds, automatic dependency updates and pinning GitHub Actions by commit (epic 08).
- New features, and changes to the look of the web UI.
- The checks by hand on Windows and macOS that remain from epics 02, 04 and 06.

## Done when

- [ ] Both compose examples run with `cap_drop: [ALL]` and only the necessary `cap_add`, and the integration tests pass with those settings.
- [ ] The decision on `sudo` versus a root process is made, implemented and described in VISION.md.
- [ ] `smbctl`, `init-samba` and `stage2-hook` are reviewed, and every finding is fixed or recorded as accepted.
- [ ] The input tests show that no field can add lines to `smb.conf` or reach a shell.
- [ ] The integration test suite covers every success criterion in VISION.md that can be automated, and runs on every pull request.
- [ ] `HEALTHCHECK` reports unhealthy when `smbd` or the web UI stops, and healthy with `LAN_IP` set.
- [ ] The exit code after a plain `docker stop` is 0, or the reason why it is not is documented.
- [ ] CI fails on severe known vulnerabilities in dependencies or the image, and on ShellCheck findings.
- [ ] The Content Security Policy no longer allows `data:`.
- [ ] `docs/security.md` exists.

## Questions to settle when planning

- Keep `sudo`, or replace it with a root process behind a Unix socket, so the container can run with `no-new-privileges`? (Recommendation: replace it, if the change to `smbctl` stays small. Try it in a prototype first, because startup also depends on it.)
- Should a read-only root filesystem be the documented default, only an option, or left out of v1.0? (Recommendation: leave it out. Accounts and `smb.conf` are written under `/etc` while the container runs, so it needs a larger change than the rest of this epic.)
- Which image scanner (for example Trivy or Grype), and at which severity should CI fail? (Recommendation: Trivy, failing on high and critical findings that have a fix. Otherwise the build can stop on something nobody can repair.)
- Should the image scan also run on a schedule, or does that wait for the weekly rebuild in epic 08? (Recommendation: wait.)

## References

- VISION.md: "Principles", "Architecture", "Security", "Deployment", "Success criteria".
- CLAUDE.md: "Rules that must not be broken". A change to `smbctl` or the sudoers rule must be called out clearly.
- Epic 01: the shutdown and s6-overlay. `tasks/01-overview.md` has the measurements of the exit code.
- Epic 06: host networking, `LAN_IP` and the discovery services.

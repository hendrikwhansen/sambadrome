---
id: "07"
title: Hardening
milestone: v1.0
depends_on: ["04", "05", "06", "09"]
status: planned
---

# 07 Hardening

## Goal

Make Sambadrome safe to recommend to others before v1.0. The container gets as few privileges as possible, the privileged parts are reviewed, the security rules in CLAUDE.md are checked by tests, and the whole product is covered by an integration test suite that runs in CI.

## Scope

- **Container privileges:**
  - Find the smallest set of Linux capabilities that `smbd`, s6-overlay and `smbctl` need. Avahi starts as root and needs to change user and chroot.
  - Document `cap_drop: [ALL]` with the needed `cap_add` in `compose.example.yaml`.
  - Find out whether the root filesystem can be read-only with `tmpfs` where Samba and s6 need to write. `init-samba` writes to `/etc/passwd`, `/etc/group`, `/etc/shadow` and `/etc/avahi/hosts`, and `stage2-hook` writes under `/etc/s6-overlay`.
- **The privilege boundary:**
  - Review `smbctl` and the sudoers rule.
  - Decide whether `sudo` stays. Docker's `no-new-privileges` option blocks `sudo`, so the alternative is a small root process under s6 that `webui` talks to over a Unix socket (see the question below).
- **Input tests:** property-based or table-driven tests that try to inject lines, `..`, very long values and special characters through every name and text field into `config.json`, `smb.conf` and `smbctl`.
- **Integration test suite** in CI that covers the success criteria in VISION.md:
  - Create through the UI, then use the share with `smbclient`.
  - Restart and recreate the container.
  - Rejected configuration and rollback.
  - Setup mode and `reset-admin`.
  - Read-only users.
- **`HEALTHCHECK`** in the Dockerfile that checks both `smbd` and the web UI. It must ask the web UI on the address it listens on, because with `LAN_IP` that is not `127.0.0.1`.
- **Clean shutdown:** check that `docker stop` and `docker compose down` stop `smbd` cleanly and that the container exits with code 0. In epic 01, s6-rc stopped `smbd` cleanly, but on Docker 29 a plain `docker stop` reported exit code 137, while `docker stop -t 10` and `docker kill -s TERM` reported 0. Find the cause, and fix it if it comes from the image.
- **Dependency and image scanning in CI:** `npm audit` for production dependencies and a scan of the image for known vulnerabilities. Severe findings fail the build.
- **Threat model** in `docs/security.md`: what Sambadrome protects, against whom, and what it expects of the network and the reverse proxy.

## Out of scope

- TLS in the image (open question in VISION.md).
- Release, documentation for users, and `SECURITY.md` (epic 08).

## Done when

- [ ] The documented compose setup runs with `cap_drop: [ALL]` and only the necessary `cap_add`, and the integration tests pass with that setup.
- [ ] The decision on `sudo` versus a root process is made, implemented and described in VISION.md.
- [ ] The input tests show that no field can add lines to `smb.conf` or reach a shell.
- [ ] The integration test suite covers every success criterion in VISION.md that can be automated, and runs on every pull request.
- [ ] `HEALTHCHECK` reports unhealthy when `smbd` or the web UI stops.
- [ ] CI fails on severe known vulnerabilities in dependencies or the image.
- [ ] `docs/security.md` exists.

## Questions to settle when planning

- Keep `sudo`, or replace it with a root process behind a Unix socket, so the container can run with `no-new-privileges`? (Recommendation: replace it, if the change to `smbctl` stays small.)
- Which image scanner (for example Trivy or Grype), and at which severity should CI fail?
- Should a read-only root filesystem be the documented default, or only an option?

## References

- VISION.md: "Principles", "Security", "Success criteria".
- CLAUDE.md: "Rules that must not be broken".

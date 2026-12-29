# CLAUDE.md

Sambadrome is an open source (MIT) Docker image that runs Samba with a Node.js web UI for managing SMB shares and users. Goals, architecture, data model, tech stack and distribution are described in [VISION.md](VISION.md). Read it before larger changes, and keep it up to date when a decision changes.

Status: epics 01 (foundation), 02 (Samba engine and CLI), 03 (web UI and authentication), 04 (user and share management), 05 (status and audit log), 06 (network discovery), 07 (hardening), 08 (publish the image), 09 (ease of use), 10 (v1.0 release), 11 (Time Machine shares), 12 (multiple storage roots) and 13 (more flexible shares) are implemented: Samba runs from `config.json`, and users, shares and access are managed in the web UI or with `docker exec sambadrome sambadrome <command>`, on the same service layer. The dashboard shows Samba's status, and every change and login is written to the audit log `/data/config/audit.log`, which is rotated at `AUDIT_LOG_MAX_MB` (default 10). With `LAN_IP`, SMB and the web UI only listen on that address, and `DISCOVERY` (off by default) lets clients find the server with WS-Discovery (`wsdd`) and mDNS (Avahi). It needs host networking (`compose.discovery.example.yaml`). Time Machine can be turned on and off for any share, with or without a size limit (`timeMachineGB`, or `timeMachine` without one), and with mDNS on, Avahi announces the visible ones by name (see `docs/time-machine.md`). The files are in `/shares` and in every folder mounted directly below `/storage`: `init-samba` finds these storages at startup, and a share outside `/shares` names its own in the field `storage`. The server accepts SMB 2.0.2 and newer, and never SMB 1. Every client logs in with a user name and a password: there is no anonymous access. The web UI has the look of the approved design, in light and dark mode and on a phone, and the folder of a new share starts empty. The container runs without `sudo`, with only the capabilities in the compose examples and with `no-new-privileges`, and Docker shows its health. Pushing a git tag `vX.Y.Z` gives the image that CI tested for that commit its version tags and a GitHub Release, and a daily update releases new patch versions by itself.

## Planning

- The work is split into epics in `docs/epics/NN-<name>.md`, listed in `docs/epics/README.md`.
- Tasks are planned from an epic into `tasks/`, numbered after the epic (`02.1-<name>.md`, `02.2-…`), with `/plan-tasks` and run with `/implement-tasks`.
- When a task changes a decision in VISION.md or an epic, update the document in the same change.

## Language

Everything in the repository is written in English: documentation, code, identifiers, comments, commit messages, log messages and UI text.

## Open source

- This is a public repository. Never commit secrets, passwords, private IP addresses, hostnames or other details about anyone's own servers. Put personal setup in `CLAUDE.local.md`, which is git-ignored.
- The project's own code is MIT licensed (see `LICENSE`). Only add dependencies with licenses compatible with MIT. Third-party software shipped in the image must be listed in `THIRD_PARTY_NOTICES.md`.
- Examples in docs use generic values (users like `alice`, `${LAN_IP}`, `192.168.1.10` only as an example address).

## Tech stack (short)

- Alpine Linux (`alpine:3.25`), Samba from Alpine's packages, s6-overlay from Alpine's package for process supervision. s6 scripts use `#!/bin/sh`.
- Node.js LTS with TypeScript via Node's built-in type stripping, no build step. Erasable syntax only: no `enum`, no `namespace`, no parameter properties.
- Fastify, Eta templates, htmx and our own stylesheet (`public/app.css`, from the approved design in `docs/design/mockups.html`). No SPA and no frontend build.
- zod for validation. Storage in JSON files with atomic writes, no database.
- `node:test` for tests, Biome for lint and formatting.

Do not add new dependencies without a good reason. Ask first.

## Commands

- `npm ci`: install dependencies.
- `npm run lint`: Biome lint and format check.
- `npm run format`: fix formatting.
- `npm run typecheck`: TypeScript type check.
- `npm test`: unit tests.
- `npm run check:pages`: opens every page of the web UI with made-up data in the installed Chrome or Edge (or the program in `CHROME_PATH`). It fails on a page wider than 375 pixels, on contrast below WCAG AA, on errors in the console, on links, buttons and fields that Tab does not reach or that show no focus, and on forms that do not work without JavaScript. The screenshots are in `test/pages/screenshots/`; `npm run check:pages -- --mockup` adds those of the approved design (`mockup-*.png`).
- `npm run test:integration`: integration tests against `sambadrome:dev` (build it first), or the image in `SAMBADROME_IMAGE`.
- `sh test/shellcheck.sh`: checks every shell script with ShellCheck (needs Docker).
- `docker build -t sambadrome:dev .`: build the image.
- `sh test/smoke-test.sh sambadrome:dev`: smoke-test the built image.

## Image and registry

- The image is published publicly as `ghcr.io/hendrikwhansen/sambadrome` for `linux/amd64` and `linux/arm64`.
- Everything in the image must build for both architectures. Do not add steps that only work on one.
- Tags: semver (`1.2.3`, `1.2`, `1`) and `latest` from git tags `vX.Y.Z`, `edge` from `main`. See "Open source and distribution" in VISION.md.
- **`main` can always be released.** Every day `.github/workflows/update.yml` updates the packages in the image, and releases what is on `main` as the next patch version when any of them changed. Do larger work on a branch, and merge it when it is finished. A new feature gets its minor version, with a tag pushed by hand right after the merge.
- The daily update commits to `main`, so run `git pull --ff-only` before you start.
- Do not update npm packages in the image or GitHub Actions as part of other work. The daily update and Dependabot do that.

## Rules that must not be broken

- **No shell with user input.** Always run commands with `execFile`/`spawn` and an argument list, never `exec` or `shell: true`. Passwords are passed via stdin, never as an argument.
- **The web process runs without root.** Anything that needs root goes through `rootfs/usr/local/bin/smbctl`, which the s6 service `smbctl` runs as root for the user `webui` only. Do not extend `smbctl` or change that service without calling it out clearly. A change to what runs as root, or to the compose examples' privileges, updates [docs/security.md](docs/security.md) in the same change.
- **Validate twice.** User and share names are validated in Node with zod and again in `smbctl`. Names must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`, and reserved names are rejected.
- **`config.json` is the source of truth.** `smb.conf` is always generated from it and never edited by hand. Every new `smb.conf` must pass `testparm -s` before it is used.
- **Passwords are never stored** in `config.json`, logs, the audit log or git.

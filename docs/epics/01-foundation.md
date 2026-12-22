---
id: "01"
title: Foundation
milestone: v0.1
depends_on: []
status: planned
---

# 01 Foundation

## Goal

Set up the repository, the tooling and an image skeleton, so that every later epic can add code, tests and image changes in small commits that are checked automatically. After this epic, every push to `main` builds a multi-arch image and publishes it as `edge` on GHCR, even though it does very little yet.

## Scope

- **Node project:** `package.json` with `"type": "module"`, an `engines` field matching the Node.js major version in the Alpine base image, and npm scripts:
  - `npm run lint` – Biome lint and format check.
  - `npm run typecheck` – `tsc --noEmit`. TypeScript is a dev dependency used only for type checking. The code runs through Node's built-in type stripping.
  - `npm test` – unit tests with `node:test`.
  - `npm run test:integration` – integration tests against a running container (empty to begin with).
- **TypeScript settings** in `tsconfig.json` that only allow erasable syntax (`erasableSyntaxOnly`, `verbatimModuleSyntax`, no emit).
- **Biome** configuration (`biome.json`).
- **Dockerfile:**
  - Alpine base image, pinned to the minor tag (currently `alpine:3.25`).
  - Samba, Node.js (runtime only) and s6-overlay installed from Alpine's packages (`samba-server`, `samba-common-tools`, `nodejs`, `s6-overlay`). s6 service scripts use `#!/bin/sh`, because Alpine's `s6-overlay` package has no `/command/execlineb`.
  - `rootfs/` copied in.
  - OCI labels, including `org.opencontainers.image.source` pointing to the GitHub repo and `org.opencontainers.image.licenses=MIT`.
- **s6 service for `smbd`** with a minimal, static `smb.conf` (the `[global]` section from VISION.md and no shares), so the container starts and `smbd` runs.
- **`.dockerignore`**, **`compose.example.yaml`** and **`.env.example`**, matching "Deployment" in VISION.md.
- **CI** (`.github/workflows/ci.yml`):
  - **On pull requests and pushes:** lint, typecheck and unit tests, then a build for `linux/amd64` and `linux/arm64` with Buildx and QEMU, and a smoke test of each architecture with `test/smoke-test.sh`.
  - **On pushes to `main` only:** the image is pushed to `ghcr.io/hendrikwhansen/sambadrome` with the tags `edge` and `sha-<commit>`, using `GITHUB_TOKEN`.
- **A short `README.md`** that says the project is work in progress, links to VISION.md and the license, and shows how to run the tests.

## Out of scope

- Generating `smb.conf` from configuration, users and shares (epic 02).
- The web UI (epic 03).
- Semver release tags (epic 08), attestations and scheduled rebuilds (epic 10).

## Done when

- [x] `npm run lint`, `npm run typecheck` and `npm test` pass locally and in CI.
- [ ] CI builds the image for both `linux/amd64` and `linux/arm64` on every pull request. (Verified on a push to `main`. No pull request has been opened yet.)
- [x] After a push to `main`, `ghcr.io/hendrikwhansen/sambadrome:edge` exists for both architectures.
- [x] `docker run` of the image starts s6-overlay, and `smbd` is running inside the container.
- [x] `testparm -s` inside the container accepts the static `smb.conf`.
- [x] The image has the OCI labels for source and license.

## Manual steps for the owner

- Create the GitHub repository `hendrikwhansen/sambadrome` and push. (Done.)
- After the first push to GHCR, make the package public in its settings on GitHub. (Not needed: it was public from the first push.)

## Questions to settle when planning

- s6-overlay or Node supervising `smbd`: settled, s6-overlay from Alpine's `s6-overlay` package.
- Alpine release and local Node: settled, `alpine:3.25`. `.nvmrc` holds Alpine's Node major (26), `engines` in `package.json` matches it, CI reads `.nvmrc`, and the smoke test fails if the image's Node major differs.

## References

- VISION.md: "Tech stack", "Open source and distribution", "Repository layout", "Deployment".

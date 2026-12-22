---
id: "08"
title: v1.0 release
milestone: v1.0
depends_on: ["07"]
status: planned
---

# 08 v1.0 release

## Goal

Make Sambadrome ready for other people to use and contribute to, and publish v1.0. After this epic, someone who has never seen the project can get it running from the README with `docker compose up -d` and the published image. Releases are made from git tags with verifiable images, and security fixes from Alpine reach users through regular rebuilds.

## Scope

- **Release workflow** (`.github/workflows/release.yml`), run on git tags `vX.Y.Z`:
  - Build for `linux/amd64` and `linux/arm64`.
  - Push the tags `X.Y.Z`, `X.Y`, `X` and `latest` to GHCR.
  - Attach build provenance and an SBOM as attestations.
  - Create a GitHub Release with the notes from `CHANGELOG.md`.
- **Scheduled rebuild:** a weekly rebuild of the newest release with updated Alpine packages. The image gets the same version tags with a new digest. It includes the scan of the image from `ci.yml`, so that new vulnerabilities are found when nobody pushes code (decided in epic 07).
- **Renovate or Dependabot** for npm packages, GitHub Actions and the base image.
- **Documentation for users:**
  - `README.md` with what Sambadrome is, screenshots, a quick start, environment variables and volumes.
  - Switch `compose.example.yaml` and the README from `:edge` to `:1`, and remove the note about `edge` under "Deployment" in VISION.md.
  - `docs/` with installation, reverse proxy examples (Caddy and Traefik), network discovery, backup and restore, migrating from `dockurr/samba`, and upgrading.
- **Project files:**
  - `CONTRIBUTING.md` with how to set up, test and submit changes.
  - `SECURITY.md` with how to report vulnerabilities privately through GitHub's security advisories.
  - `CHANGELOG.md` in the "Keep a Changelog" format.
  - `THIRD_PARTY_NOTICES.md` with the licenses of the software in the image (Samba GPL-3.0, Alpine packages, Node.js, s6-overlay, npm dependencies, htmx, Lucide icons).
  - Issue and pull request templates.
- **Release v1.0.0:** tag it, check the published image on both architectures, and check the GitHub Release.

## Out of scope

- A mirror on Docker Hub (open question in VISION.md, listed under "Later").
- New features. Everything listed under "Later" in VISION.md comes after v1.0.

## Done when

- [ ] Pushing a tag `vX.Y.Z` publishes the image with all version tags, attestations and a GitHub Release, without manual steps.
- [ ] `gh attestation verify` succeeds for the published image.
- [ ] The scheduled rebuild has run at least once and published a new digest.
- [ ] Following only the README, a clean machine runs Sambadrome with the published image, completes the wizard and uses a share. This is checked by hand.
- [ ] `compose.example.yaml` and the README use `ghcr.io/hendrikwhansen/sambadrome:1`.
- [ ] `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md` and `THIRD_PARTY_NOTICES.md` exist.
- [ ] `ghcr.io/hendrikwhansen/sambadrome:1.0.0` and `:latest` can be pulled without logging in.

## Questions to settle when planning

- Mirror the image to Docker Hub from v1.0, or later? (Open question in VISION.md. Recommendation: later.)
- Renovate or Dependabot? (Recommendation: Dependabot, as it needs no extra app.)
- Should the scheduled rebuild also update `edge`, or only release tags?

## References

- VISION.md: "Open source and distribution", "Deployment", "Migrating from dockurr/samba", "Success criteria".

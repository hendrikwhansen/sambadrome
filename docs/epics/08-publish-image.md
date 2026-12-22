---
id: "08"
title: Publish the image
milestone: v0.6
depends_on: ["07"]
status: planned
---

# 08 Publish the image

## Goal

Publish Sambadrome as a version on the public registry, so that it can be tested on a real Linux server. After this epic, pushing a git tag such as `v0.6.0` publishes `ghcr.io/hendrikwhansen/sambadrome:0.6.0`, and anyone can pull it without logging in.

The owner then tests that image on their own server: pull it, configure it and start it. The rest of the v1.0 release waits for that test and is in [epic 10](10-v1-release.md).

## Starting point

- `ci.yml` already publishes `edge` and `sha-<commit>` for `linux/amd64` and `linux/arm64` on every push to `main`, and they can be pulled without logging in.
- `edge` moves with every push, so it is not a fixed version to test or to go back to. There are no git tags and no version tags yet.
- `docker compose up -d` from the README with the published image has never been tried on a real server.

## Scope

- **Release workflow** (`.github/workflows/release.yml`), run on git tags `vX.Y.Z`:
  - Publish the tag `X.Y.Z` to GHCR for `linux/amd64` and `linux/arm64`.
  - Only publish an image that has passed the checks, the scan and the tests in `ci.yml`.
  - The workflow never overwrites a version that is already published. (Only the scheduled rebuild in epic 10 will do that, on purpose.)
- **README:** how to use a fixed version instead of `edge` in `compose.yaml`.
- **Release v0.6.0:** push the tag, then pull the published image without logging in and run the smoke test against it, on both architectures.

Only Linux hosts are covered. Docker Desktop on Windows and macOS is not tested or documented. Clients on every system can still connect to the shares.

## Out of scope

- The tags `X.Y`, `X` and `latest`, attestations, GitHub Releases, `CHANGELOG.md`, scheduled rebuilds, automatic dependency updates, and the documentation and project files for v1.0 (epic 10).
- The test on the owner's server, and replacing the Samba server that runs there. The owner does that after this epic.
- Changing the compose examples. They stay on `edge` until v1.0.

## Done when

- [x] Pushing a tag `vX.Y.Z` publishes `ghcr.io/hendrikwhansen/sambadrome:X.Y.Z` for both architectures, without manual steps.
- [x] A tag on a commit that has not passed CI publishes nothing.
- [x] `ghcr.io/hendrikwhansen/sambadrome:0.6.0` can be pulled without logging in, and passes the smoke test on both architectures.
- [x] The README says how to use a fixed version.

## Questions to settle when planning

- Build the image again for the version, or give the image `sha-<commit>` from `ci.yml` the version tag: settled, the existing image gets the version tag. What is released is then exactly what was tested, and the workflow is small. The scheduled rebuild in epic 10 needs a build of its own.

## References

- VISION.md: "Open source and distribution", "Deployment".

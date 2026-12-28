---
id: "10"
title: v1.0 release
milestone: v1.0
depends_on: ["07", "08", "11", "12", "13"]
status: planned
---

# 10 v1.0 release

## Goal

Publish v1.0 and leave a project that looks after itself. After this epic, someone who has never seen Sambadrome can get it running from the README with `docker compose up -d` and the published image, and security fixes in Alpine and the npm packages reach them as new versions without anyone doing anything.

This was epic 08 until the publishing of a version was split out, so that it can be tested on a real server first. Finished task records that leave something to epic 08 mean this epic, except for the release workflow and the tag `X.Y.Z`, which are in [epic 08](08-publish-image.md).

## Premises

The owner decided these before planning:

- **Free for everyone.** Anyone may pull the image and use it, commercially or not, and anyone may fork the repository and make their own version.
- **Updated by itself.** The image is built every day with updated dependencies. When none of them has changed, nothing is released.
- **Little time for it.** Sambadrome covers the owner's own needs, and others are welcome to use it. Suggestions and pull requests are welcome too, but may never be answered, reviewed or merged. Everything in this epic is chosen so that it needs as little upkeep as possible.

## Before this epic

Epics 08, 11, 12 and 13 are done, and the owner runs version 0.8.0 on their own Linux server. The fixes made since then (tasks 13.10 and 13.11) are on `main` and come with v1.0.

## Scope

### Releases

- **Release workflow** (`.github/workflows/release.yml` from epic 08), extended:
  - Also move the tags `X.Y`, `X` and `latest` to the new version.
  - Build provenance and an SBOM for each architecture, as attestations. `ci.yml` makes them for every image it publishes, because that is where the image is built. A version is the same image with more tags, so they apply to it too.
  - Create a GitHub Release. Its notes are made by the workflow: the commits since the last version, and the packages that changed with their old and new version. There is no `CHANGELOG.md` to keep up to date by hand.
- **Daily update** (a scheduled workflow):
  - It updates the Alpine packages at once, within the Alpine version in the `Dockerfile` (`3.25`). That takes in new base images of that version (`3.25.1`), and also fixes that are in Alpine's repository but not yet in a base image, because the build runs `apk upgrade`. It updates npm packages to new minor and patch versions, and only to those that have been published for at least 7 days, so that a hijacked package has time to be found. That goes for the packages they depend on too. Only packages that are in the image are updated, not the development tools.
  - It compares the result with the newest release: the Alpine and npm packages in the image, for both architectures, read from the published image. There is no list of them in the repository. When they are the same, it stops, and nothing is released. A new version of a development tool or a GitHub Action is not a reason for a release.
  - When something has changed, the image goes through everything in `ci.yml`: checks, scan, smoke tests on both architectures and integration tests. Only when all of it passes is it released, as the next patch version (`1.0.1`). A version that is published is never overwritten.
  - Every day, also when no dependency has changed, it scans the newest release with Grype, so that new vulnerabilities are found when nobody pushes code (decided in epic 07). When the update has the fix, the fix is released like any other update. When a fix exists that the update does not bring, the run fails, so that the owner can look at it. That goes for a fix of an npm package that is less than 7 days old too: the run fails every day until it is old enough, or until the owner updates the package by hand. Like in `ci.yml`, vulnerabilities that nobody has a fix for do not count.
  - A vulnerability that the newest release already has, and that the update does not fix, must not hold back the rest of the update. A fix for Samba does not wait for a fix in an npm package. The run still ends as failed, so that the owner hears about it.
  - When it fails, GitHub's own e-mail about a failed scheduled run is the notice. Nothing else is set up.
- **`main` can always be released.** The daily update releases what is on `main`, so larger work is done on a branch and merged when it is finished. A new feature gets its minor version, with a tag pushed by hand, right after the merge. Otherwise it comes out with the next patch version.
- **What the owner reviews by hand:** new major versions of npm packages, and a new version of Alpine (`3.25` to `3.26`). Alpine's number looks like a minor version, but it brings new versions of Samba and perhaps a new major version of Node.js. Dependabot opens a pull request for each, once a month, so that the owner hears about them, and `ci.yml` tests it. Once merged, it is released by the next daily update, unless the owner tags a version first.
- **GitHub Actions** are pinned by commit, and Dependabot collects their updates in one pull request a month. It does the same for the development tools (Biome, TypeScript and the Node.js types), which are not in the image. Dependabot does not touch what the daily update takes care of.

### Documents and project files

- **`README.md`** starts with what Sambadrome is, a screenshot and a quick start. Building and developing move to the end. The section "Status" is replaced by what a user should know:
  - The project is maintained for the owner's own needs. Issues and pull requests are welcome, but may not be answered or merged, and a fork is a good way to go in another direction. This takes the place of `CONTRIBUTING.md`, issue templates and pull request templates.
  - Time Machine and several storages are covered by automated tests, but have not been tried with a real Mac or on a server with two disks. The checks stay open in epics 11, 12 and 13.
  - Only Linux is supported as a host.
  - Which tag to choose: `1` gets every update, `1.0` only patch versions, and `1.0.0` never changes. An update only reaches a server when the image is pulled and the container is created again.
- `compose.example.yaml`, `compose.discovery.example.yaml` and the README change from `:edge` to `:1`, and the note about `edge` under "Deployment" in VISION.md is removed.
- The steps for migrating from `dockurr/samba` are moved from VISION.md to the README.
- **`SECURITY.md`**, short: report vulnerabilities privately through GitHub's security advisories, only the newest version is supported, and there is no promised response time.
- **`THIRD_PARTY_NOTICES.md`** is checked against the image. It says plainly that MIT covers the project's own code, and that whoever passes on the image or a changed version of it must also follow the licenses of the software in it, such as Samba's GPL-3.0.
- `docs/security.md` and `CLAUDE.md` describe the daily update and the rule about `main`.

### Settings on GitHub

Changed by the owner, or after the owner has approved them: turn on private vulnerability reporting, turn off the empty wiki, and add topics.

### The release

- Release v1.0.0: tag it, and check the image on both architectures, the attestations and the GitHub Release.

## Out of scope

- A mirror on Docker Hub (listed under "Later" in VISION.md).
- `CONTRIBUTING.md`, `CHANGELOG.md`, and templates for issues and pull requests. See "Premises".
- Separate guides for installation and for Traefik. The README covers installation, updating, backup, network discovery and a reverse proxy with Caddy.
- Docker Desktop on Windows and macOS as a host.
- New features. Everything listed under "Later" in VISION.md comes after v1.0.

## Done when

- [ ] Pushing a tag `vX.Y.Z` publishes the image with all version tags, attestations and a GitHub Release, without manual steps.
- [ ] `gh attestation verify` succeeds for the published image.
- [ ] A daily update where nothing has changed has run and released nothing.
- [ ] A daily update where something has changed has released a new patch version by itself, with a list of what changed.
- [ ] A daily update with a failing test releases nothing and leaves `main` as it was.
- [ ] The newest release is scanned every day, also when no dependency has changed.
- [ ] Dependabot opens pull requests for new major versions of npm packages, new versions of Alpine, GitHub Actions and the development tools, and for nothing else.
- [ ] The schedule keeps running when nobody touches the repository for 60 days.
- [ ] Following only the README, a clean Linux machine runs Sambadrome with the published image, completes the wizard and uses a share. This is checked by hand.
- [ ] The compose examples and the README use `ghcr.io/hendrikwhansen/sambadrome:1`.
- [ ] `README.md`, `SECURITY.md` and `THIRD_PARTY_NOTICES.md` are as described above.
- [ ] `ghcr.io/hendrikwhansen/sambadrome:1.0.0`, `:1` and `:latest` can be pulled without logging in.

## Known limits to plan for

- GitHub turns off scheduled workflows in a public repository after 60 days without activity in it. Each daily release therefore adds a commit to `main`, which is empty when only Alpine packages changed.
- A push or a tag made with the workflow's own `GITHUB_TOKEN` does not start other workflows. `workflow_dispatch` does. So the daily update must start `ci.yml` and `release.yml` itself, or call them.
- The image is only tested by what CI covers. The integration tests run on `amd64`, and `arm64` only gets the smoke test, also for versions that are released without anyone looking.

## Questions to settle when planning

Settled:

- Where it is recorded which packages a release has: in the released image. The daily update reads them from there, and the history is in the GitHub Releases and in the commits of the daily update.
- What the owner's use of version 0.8.0 found: nothing that must be fixed before v1.0.
- An npm package with a serious vulnerability whose fix is less than 7 days old: the daily run fails every day, and other updates are released meanwhile.
- Same version with a new digest, or a new version, when only packages change: a new patch version. Everyone can then see what they run, and go back.
- Renovate or Dependabot: Dependabot, for GitHub Actions and for the versions that the owner reviews.
- The development tools: Dependabot collects them in one pull request a month. The daily update leaves them alone, so that a new check in a tool never stops a security fix.
- Mirror to Docker Hub from v1.0, or later: later.
- Docker Desktop as a host: not supported, only Linux.
- Wait for the checks with a real Mac and with two disks: no, the README says that they have not been done.
- `edge` follows `main`, so it gets the same updates.

## References

- VISION.md: "Open source and distribution", "Deployment", "Migrating from dockurr/samba", "Success criteria".

# posh-samba

A Docker image that runs Samba together with a small web UI for creating and managing SMB shares and users in the browser.

## Status

Work in progress, not ready for use. The image currently starts Samba with a fixed configuration and no shares. Managing shares and users comes in later milestones, see the [roadmap](VISION.md#roadmap).

## Documentation

- [VISION.md](VISION.md): goals, architecture and data model.
- [docs/epics](docs/epics/README.md): the plan, split into epics.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): third-party software in the image.

## Development

Requires Node.js with the major version in `.nvmrc` (for example `nvm use`) and Docker with Buildx.

```sh
npm ci                      # install dependencies
npm run lint                # Biome lint and format check
npm run format              # fix formatting
npm run typecheck           # TypeScript type check
npm test                    # unit tests
npm run test:integration    # integration tests against posh-samba:dev (build it first), or the image in POSH_SAMBA_IMAGE
```

## Building the image

```sh
docker build -t posh-samba:dev .
sh test/smoke-test.sh posh-samba:dev
```

To build and test each architecture, as CI does:

```sh
docker buildx build --platform linux/amd64 --load -t posh-samba:amd64 .
sh test/smoke-test.sh posh-samba:amd64 linux/amd64

docker buildx build --platform linux/arm64 --load -t posh-samba:arm64 .
sh test/smoke-test.sh posh-samba:arm64 linux/arm64
```

Running the arm64 image on an amd64 machine needs QEMU (included in Docker Desktop).

## Node.js version

The image uses Node.js from Alpine's `nodejs` package in the pinned base image (`alpine:3.25`, Node 26). `.nvmrc` and `engines` in `package.json` follow that major. When the base image moves to a new Alpine release with a new Node major, update `Dockerfile`, `.nvmrc` and `engines` in the same change. The unit tests and the smoke test fail if they disagree.

## Continuous integration

`.github/workflows/ci.yml` runs the checks and builds and smoke-tests both architectures on every pull request and push. The integration tests run on amd64. Pushes to `main` publish `ghcr.io/hendrikwhansen/posh-samba:edge` and `:sha-<commit>`. `edge` is not for production use.

## Trying it

Copy `compose.example.yaml` to `compose.yaml` and `.env.example` to `.env`, set `LAN_IP`, and run:

```sh
docker compose up -d
```

It does very little yet: Samba starts, but there are no shares or users and no web UI.

## License

MIT, see [LICENSE](LICENSE). The image contains third-party software under its own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

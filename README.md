# posh-samba

A Docker image that runs Samba together with a small web UI for creating and managing SMB shares and users in the browser.

## Status

Work in progress. The image runs Samba with shares and users that are managed on the command line. The web UI comes next, see the [roadmap](VISION.md#roadmap).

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

## Using it

Copy `compose.example.yaml` to `compose.yaml` and `.env.example` to `.env`, set `LAN_IP` to the host's LAN address, and run:

```sh
docker compose up -d
```

The web UI is not there yet, so the port line for it in `compose.example.yaml` has no effect. Create a user, a share and access with the `posh-samba` command:

```sh
docker exec -it posh-samba posh-samba user add alice
docker exec posh-samba posh-samba share add Data --path data --comment "Shared files"
docker exec posh-samba posh-samba access grant Data alice rw
```

Then connect as `alice` to `\\192.168.1.10\Data` on Windows, or `smb://192.168.1.10/Data` on macOS and Linux (use your own `LAN_IP`). The files are in `./shares/data`.

With `-it`, the command asks for the password twice. In a script, use `-i` and give the password as the first line on stdin, never as an argument:

```sh
printf '%s\n' "$PASSWORD" | docker exec -i posh-samba posh-samba user add alice
```

`docker exec posh-samba posh-samba --help` lists every command: `user list|add|passwd|enable|disable|del`, `share list|add|edit|del` and `access grant|revoke`. Warnings and notes go to stderr, and the exit code is 0 when the command is done.

### Good to know

- `PUID` and `PGID` are the owner of every file that clients write, whichever user writes it. A folder that already exists is left as it is. If `PUID`/`PGID` cannot use it, the command warns, and you fix it yourself with `sudo chown -R <PUID>:<PGID> shares/<folder>`.
- When access is removed or reduced, a user is disabled or deleted, or a user gets a new password, that user's connections are closed at once. When a share is deleted or made read-only, all connections to it are closed. Everyone else stays connected. When access is raised, nobody is disconnected, and connected clients get the new access when they reconnect. Clients normally reconnect by themselves.
- A share's name and folder cannot be changed. Delete the share and create it again: the files stay, and access must be granted again.
- `./config` is owned by user ID 64000 and group `PGID`, and others have no access, so use `sudo` to edit it. `config.json` is the source of truth, and it is read when the container starts: run `docker restart posh-samba` after you have edited it by hand. Do not edit `smb.conf`.
- If `config.json` cannot be used, the container stops and says why in `docker logs posh-samba`. The file is not overwritten. With `restart: unless-stopped`, Docker keeps trying to start it until you fix the file.
- Back up `./config` and `./samba-state` together. Passwords are only in `./samba-state`, never in `config.json`.

## License

MIT, see [LICENSE](LICENSE). The image contains third-party software under its own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

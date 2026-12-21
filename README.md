# posh-samba

A Docker image that runs Samba together with a small web UI for creating and managing SMB shares and users in the browser.

## Status

Work in progress. Users, shares and access are managed in the web UI or on the command line. The status of Samba is in the web UI and on the command line (`posh-samba status`). The audit log of every change and login is in the web UI and in the file `./config/audit.log`. The next step is in the [roadmap](VISION.md#roadmap).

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

`docker compose` refuses to start without `LAN_IP`. Then run `docker logs posh-samba`, open the address it shows (`http://<LAN_IP>:8445/setup`), and set the admin password with the setup token from the log. See [The web UI](#the-web-ui).

Then, in the web UI:

1. **Users**, "New user": create the user `alice` with a password.
2. **Shares**, "New share": create the share `Data` with the folder `data`.
3. On the page of the share that opens, give `alice` read/write access.

Connect as `alice` to `\\192.168.1.10\Data` on Windows, or `smb://192.168.1.10/Data` on macOS and Linux (use your own `LAN_IP`). The files are in `./shares/data`. Every change takes effect at once, without a restart.

### The command line

The `posh-samba` command does the same as the web UI, for example in scripts:

```sh
docker exec -it posh-samba posh-samba user add alice
docker exec posh-samba posh-samba share add Data --path data --comment "Shared files"
docker exec posh-samba posh-samba access grant Data alice rw
```

With `-it`, the command asks for the password twice. In a script, use `-i` and give the password as the first line on stdin, never as an argument:

```sh
printf '%s\n' "$PASSWORD" | docker exec -i posh-samba posh-samba user add alice
```

`docker exec posh-samba posh-samba --help` lists every command: `user list|add|passwd|enable|disable|del`, `share list|add|edit|del` and `access grant|revoke`, plus `status` and `reset-admin`. Warnings and notes go to stderr, and the exit code is 0 when the command is done.

`posh-samba status` shows whether `smbd` runs, the Samba version, who is connected and which files are open, for example:

```text
smbd is running (Samba 4.21.0).

Connections:
USER   ADDRESS       PROTOCOL  ENCRYPTION  SHARE  SINCE
alice  192.168.1.20  SMB3_11   off         Data   2026-12-21 14:03:05

Open files: none
```

It exits with 1 when `smbd` is not running or its status cannot be read. A failed command prints `error: …` on stderr and, for a known Samba error, `detail: …` with Samba's own text.

## The web UI

The user name is `admin`. The password is set the first time the web UI is opened, with the setup token that the container writes to its log. A new token is written each time the container starts, until the password is set.

- **Dashboard:** shows whether `smbd` runs, the Samba version, the connections and the open files. The status refreshes every 10 seconds and does not keep your login alive. When `smbd` is not running, the dashboard says so and the rest of the page still works.
- **Audit log:** every change to users, shares and access (also one that was rolled back), every login, failed login and logout, the setup (also a wrong setup token), a changed or refused admin password, and `reset-admin` are written to `./config/audit.log` as JSON Lines, and the page "Audit log" shows them, newest first, with a filter by action and target and 50 entries per page. When the file reaches `AUDIT_LOG_MAX_MB` it is moved to `audit.log.1`, and the older `audit.log.1` is deleted. Times are shown in `TZ`. Passwords and the setup token are never written. If an entry cannot be written, the change stays made and a warning is shown.
- **Errors:** known errors from Samba are explained in plain words, with Samba's own text in a closed "Details" element. The original text is also in the container's log.
- **Changed in the meantime:** if shares or users have been changed since a page was opened, in another tab or on the command line, the page refuses to save and asks you to load it again. Nothing is overwritten.
- **Deleting a share** never deletes its folder or files. Delete them on the server if you do not need them.
- **Forgotten password:** run `docker exec posh-samba reset-admin`. It deletes the admin password, logs everyone out and returns to setup mode with a new token in the log. Shares, users and connected clients are not touched.
- **Limits:** 10 wrong passwords in 15 minutes from one address block that address, and 100 in total block new logins for everyone until the 15 minutes are over. Those who are already logged in are not affected, and restarting the container clears the block.
- **A damaged `admin.json`:** the web UI is closed with a message, and Samba keeps running. Restore the file from a backup, or run `reset-admin`.

### Settings

Set these in `environment:` in `compose.yaml`. An invalid value stops the container with an error in the log.

| Variable | Default | What it does |
|---|---|---|
| `PUID`, `PGID` | `1000` | Owner of the files that clients write. |
| `TZ` | none | Time zone, such as `Europe/Copenhagen`. |
| `WEBUI_URL` | none | Where the web UI is reached, such as `http://192.168.1.10:8445`. Only used to show a link in the log. |
| `TRUSTED_PROXY` | none | The address or network of the reverse proxy, such as `172.30.0.2`. Only requests from there are believed for the visitor's address and HTTPS. Left out, nothing is trusted. |
| `SESSION_IDLE_MINUTES` | `60` | A login ends after this long without use. |
| `SESSION_MAX_MINUTES` | `720` | A login ends this long after it began. |
| `WEBUI_ADDRESS` | `0.0.0.0` | The address the web UI listens on inside the container. |
| `WEBUI_PORT` | `8080` | The port the web UI listens on inside the container. |
| `AUDIT_LOG_MAX_MB` | `10` | The audit log is rotated at this size in MiB (1–1024). One old file, `audit.log.1`, is kept. |

### Reverse proxy with TLS

On the LAN port, the admin password is sent unencrypted on the local network. To avoid that, put a reverse proxy with TLS in front of the web UI and leave out the web UI's port. This is an example with Caddy, which was checked with `docker compose config` but not started, so treat it as a starting point. `compose.yaml`:

```yaml
services:
  posh-samba:
    image: ghcr.io/hendrikwhansen/posh-samba:edge
    container_name: posh-samba
    environment:
      PUID: "1000"
      PGID: "1000"
      TZ: "Europe/Copenhagen"
      WEBUI_URL: "https://nas.example.com"
      TRUSTED_PROXY: "172.30.0.2"   # the address of caddy below
    ports:
      - "${LAN_IP:?Set LAN_IP in .env to the host's LAN address}:445:445"   # no port for the web UI
    volumes:
      - ./config:/data/config
      - ./samba-state:/var/lib/samba
      - ./shares:/shares
    networks:
      - web
    restart: unless-stopped

  caddy:
    image: caddy:2
    ports:
      - "${LAN_IP}:443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./caddy:/data
    networks:
      web:
        ipv4_address: 172.30.0.2
    restart: unless-stopped

networks:
  web:
    ipam:
      config:
        - subnet: 172.30.0.0/24       # choose one that is not in use
          ip_range: 172.30.0.128/25   # other containers get addresses from here
```

`Caddyfile`:

```
nas.example.com {
    tls internal
    reverse_proxy posh-samba:8080
}
```

- `nas.example.com` must point to the server's LAN address in your local DNS.
- `tls internal` makes a certificate that browsers warn about until Caddy's root certificate is installed on the device.
- Caddy sends the visitor's address and HTTPS to posh-samba by itself.
- `TRUSTED_PROXY` is the proxy's address. Without it, all visitors look like the proxy, so one of them can block the login for all, and the cookie is not marked `Secure`. Do not set it to a network where others than the proxy can connect.
- The web UI must be at the root of its address, not under a path.

## Good to know

- `PUID` and `PGID` are the owner of every file that clients write, whichever user writes it. A folder that already exists is left as it is. If `PUID`/`PGID` cannot use it, the web UI and the command warn, and you fix it yourself with `sudo chown -R <PUID>:<PGID> shares/<folder>`.
- When access is removed or reduced, a user is disabled or deleted, or a user gets a new password, that user's connections are closed at once. When a share is deleted or made read-only, all connections to it are closed. Everyone else stays connected. When access is raised, nobody is disconnected, and connected clients get the new access when they reconnect. Clients normally reconnect by themselves.
- A share's name and folder cannot be changed. Delete the share and create it again: the files stay, and access must be granted again.
- `./config` is owned by user ID 64000 and group `PGID`, and others have no access, so use `sudo` to edit it. It also has `admin.json` (the admin password's hash) and `session.key`, which only user ID 64000 can read. `config.json` is the source of truth, and it is read when the container starts: run `docker restart posh-samba` after you have edited it by hand. Do not edit `smb.conf`.
- If `config.json` cannot be used, the container stops and says why in `docker logs posh-samba`. The file is not overwritten. With `restart: unless-stopped`, Docker keeps trying to start it until you fix the file.
- Back up `./config` and `./samba-state` together. Passwords are only in `./samba-state`, never in `config.json`.

## License

MIT, see [LICENSE](LICENSE). The image contains third-party software under its own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

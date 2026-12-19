# 03 Web UI and authentication — task overview

Source: `docs/epics/03-web-ui-and-authentication.md`
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [03.1](03.1-web-server.md) | Web server in the image | – | Fastify runs as the s6 service `webui` without root, with checked settings, security headers and one log line per request. |
| [03.2](03.2-page-layout.md) | Page layout and static files | 03.1 | Eta layout, form field and error pages in English (D1), with Pico CSS and htmx served from the image. |
| [03.3](03.3-admin-store.md) | Admin password store | – | `admin.json` with a scrypt hash and a random session ID, written atomically, and never taken as missing when it is only damaged. |
| [03.4](03.4-login-and-sessions.md) | Login, sessions and CSRF | 03.2, 03.3 | Every page requires login and every form a CSRF token. Sessions expire, and survive a container restart (D5). |
| [03.5](03.5-rate-limiting.md) | Rate limiting and proxy trust | 03.4 | Wrong passwords are limited per address and in total (D3), and `TRUSTED_PROXY` gives the right address and HTTPS (D4). |
| [03.6](03.6-setup-wizard.md) | Setup mode and first-run wizard | 03.5 | A new installation is claimed with the token from the log, which shows a link from `WEBUI_URL` (D6). |
| [03.7](03.7-dashboard.md) | Dashboard and navigation | 03.6 | Start page with the number of shares and users, the menu, and placeholder pages for both. |
| [03.8](03.8-change-password.md) | Change the admin password | 03.7 | The administrator changes the password, and all other sessions are logged out. |
| [03.9](03.9-reset-admin.md) | The reset-admin command | 03.6 | `reset-admin` returns to setup mode with a new token, without touching Samba. |
| [03.10](03.10-end-to-end-and-docs.md) | End-to-end tests and documentation | 03.8, 03.9 | The epic is tested over HTTP against the container, and the example setup (D2), the README and the other documents are up to date. |

## Decisions

- D1: UI language, and where its texts live? → English, in the pages. English only. Texts are written directly in the page templates, all in one folder. (This overrides the epic's recommendation of one place for all texts.)
- D2: How should the example setup make the web UI reachable? → LAN port, proxy documented. `compose.example.yaml` keeps publishing the UI on the LAN address, port 8445. The README explains that the password is unencrypted this way and shows how to use a reverse proxy with TLS instead.
- D3: Who is blocked after too many wrong passwords or setup tokens? → Address and total. 10 failed attempts in 15 minutes from one address blocks that address; 100 failed attempts in total blocks new logins for everyone until the 15 minutes are over. Those already logged in are not affected, and restarting the container clears the block. Applies to login, the first-run wizard and changing the admin password.
- D4: Setting that names the reverse proxy? → `TRUSTED_PROXY`. An optional environment variable with the proxy's address or network, such as `172.20.0.0/16`. Only requests from there are believed (visitor address and HTTPS). Left out, nothing is trusted.
- D5: Session library? → Keep `@fastify/secure-session`, as the epic describes. Logins survive a container restart. Builds for other systems are removed from the image. VISION.md is corrected to say that this one dependency is native.
- D6: What does the log write as the setup address? → `WEBUI_URL`. An optional environment variable, filled in by `compose.example.yaml` from `LAN_IP` (`http://${LAN_IP}:8445`). The log then shows a clickable link. Left out, the log shows a general text instead.

## Assumptions

The code in the task files was written and run as a prototype during planning: lint, type check and unit tests after each task, the built image on amd64 (and after 03.4 on arm64), all existing integration tests, and the whole web UI over HTTP and in a headless Chromium. It is in the tasks so that the worker does not have to find out again how the libraries behave. After the first review, the error pages and the visitor's session were changed, and the checks, the smoke test on amd64 and the integration tests were run again, but not the Chromium part. The example with Caddy in 03.10 was only checked with `docker compose config`.

Dependencies

- **Only the packages named in VISION.md are added**: `fastify`, `eta`, and the session, CSRF and rate limit plugins. `@fastify/formbody`, `@fastify/static`, `@fastify/view` and `@fastify/helmet` would each replace a few lines, so they are left out.
- **Pico CSS and htmx are copied into `public/`** with the version in the file name, and browsers keep them for a year. Only a fixed list of files is served.

Settings

- **Names of the other environment variables:** `WEBUI_ADDRESS` (default `0.0.0.0`), `WEBUI_PORT` (default `8080`, from 1024, because the web UI has no root), `SESSION_IDLE_MINUTES` (default 60) and `SESSION_MAX_MINUTES` (default 720), both from 1 minute to 30 days. An empty value means the default.
- **An invalid value stops the whole container with a clear error**, also Samba, like an invalid `PUID` today.
- **`TRUSTED_PROXY` takes one IP address or one network.** Host names, lists and networks of size `/0` are refused.
- **`WEBUI_URL` is `http://` or `https://` with a host and an optional port.** The web UI always runs at the root of its address, not under a path. The value is only used in the log.
- **`compose.example.yaml` refuses to start without `LAN_IP`.** Today an empty value publishes SMB, and would now also publish the login page, on every address of the host.
- **The README's proxy example uses Caddy** and leaves out the LAN port for the web UI, so that nobody can go around the proxy.

Authentication

- **A random session ID in `admin.json` replaces the epic's generation counter.** A counter would start over after `reset-admin`, and old cookies would work again.
- **The scrypt cost is N=2^15, r=8, p=3** (32 MB, one of OWASP's recommended settings). A login takes about 0.7 seconds in the image on a PC, and probably a few seconds on a Raspberry Pi.
- **`admin.json` and `session.key` can only be read by `webui`** (mode 0600), unlike `config.json`, which the group `PGID` can read. With them, someone could forge a login.
- **If `admin.json` exists but cannot be used, the web UI is closed** with a page that says to restore it or run `reset-admin`. It never falls back to setup mode. Samba and the container keep running, unlike with a damaged `config.json`, because `reset-admin` only works in a running container.
- **A missing or damaged `session.key` is replaced.** The only effect is that everyone is logged out.
- **The admin password is 12 to 1024 characters** without control characters. No other rules.
- **Login, wizard and change password share the same counters**, and only wrong passwords and tokens count, not forms that are filled in wrongly.
- **An address that is already blocked does not add to the total.** Otherwise one machine could lock out everyone alone.
- **The block on everyone does not stop a logged-in administrator from changing the password**, but the limit per address does. An attack is when a new password may be needed.
- **During a block, the right password is refused too.** The page says how many minutes are left.
- **IPv6 visitors are counted by their /64 network.**
- **Logging out ends the session in that browser only.** Changing the password requires the current one, keeps this browser logged in and logs out all others.
- **A login page that is left open expires after `SESSION_IDLE_MINUTES`**, counted from when it was last loaded, also for someone who is not logged in. The same goes for the wizard. The answer then says to open the page again.
- **After login the administrator always lands on the dashboard**, not on the page first asked for. The user name field shows `admin` and cannot be changed.
- **A link to the web UI from another site opens the login page and ends the session in that browser.** This follows from `SameSite=Strict`, which VISION.md requires. Bookmarks and typed addresses are not affected.
- **`/setup` after setup behaves like any unknown page:** it redirects to `/login` when logged out and gives 404 when logged in.
- **The setup token is 32 hexadecimal characters**, only kept in memory, and written to the log as plain text.
- **The web process looks at `admin.json` on every request and once a second.** That is how it notices `reset-admin`, without a signal or extra privileges.
- **`reset-admin` does not ask for confirmation**, and says that the new token is in the log without printing it.
- **A logged-out htmx request gets 401 with `HX-Redirect`** (needed from epic 04).

Pages and logs

- **Exception to D1: a few texts are in the code, not in the templates.** They are short messages about the form that was just sent ("The password is wrong.", "Too many wrong attempts ..."), the error messages that the command line shows too, and the one line "Bad request." for an address that cannot be decoded. Every whole page, also the error pages, has its texts in a template.
- **The menu links to `/users` and `/shares`, which show the CLI commands** until epic 04 replaces them.
- **One log line per request** (method, path, status, time, address), without static files, query strings, form contents and cookies. Logins, refused logins, setup and password changes have a line of their own.
- **No public health page.** Epic 07 decides on `HEALTHCHECK`.
- **If the web process crashes, s6 restarts it**, and Samba is not affected.
- **Between 03.4 and 03.6, a new installation has no way to set a password.** The web UI is then closed, not open. The CLI works all the time.

## Not verifiable during the run

- How the pages look and work in the owner's own browsers and on a phone. They were only opened in a headless Chromium.
- The setup with a real reverse proxy, and how long a login takes on a Raspberry Pi.
- CI on GitHub, because the repository has no remote.

---
id: "03"
title: Web UI and authentication
milestone: v0.2
depends_on: ["02"]
status: planned
---

# 03 Web UI and authentication

## Goal

Give Sambadrome a web UI that only the administrator can use. After this epic, a new installation starts in setup mode, the administrator sets the password in the first-run wizard with the setup token from the log, and every page requires login. The UI only has a dashboard so far. Epic 04 adds users and shares.

## Scope

- **Web server:**
  - Fastify as the s6 service `webui`, running as the user `webui`.
  - Listen address and port are set by environment variables (default `0.0.0.0:8080` inside the container).
  - Structured logs to stdout, without secrets.
  - `TRUSTED_PROXY` (optional, one IP address or network such as `172.20.0.0/16`): only requests from there are believed for the visitor address and HTTPS. Left out, nothing is trusted.
- **Layout:**
  - Eta templates for the page layout, navigation and form fields with error messages.
  - Pico CSS and htmx are vendored into `public/` and served by the web server.
  - No inline scripts, so a strict Content Security Policy can be used.
- **Security headers:** CSP, `X-Content-Type-Options`, `Referrer-Policy` and `frame-ancestors 'none'`.
- **Setup mode and the first-run wizard**, as in "First-run wizard" in VISION.md:
  - If `admin.json` does not exist, every page redirects to `/setup`.
  - A random setup token is written to the log together with the setup URL (from the optional `WEBUI_URL`). A new token is generated on each restart until setup is completed.
  - The wizard asks for the token and the password twice (at least 12 characters).
  - The password is saved as a scrypt hash in `admin.json`, the token stops working and the administrator is logged in.
- **Login and sessions:**
  - Login with the fixed username `admin`.
  - Sessions in signed, encrypted cookies (`@fastify/secure-session`). The key is generated on first start and stored in `/data/config`.
  - Sessions expire after 1 hour of inactivity and after 12 hours in total. Both can be set with `SESSION_IDLE_MINUTES` and `SESSION_MAX_MINUTES`.
  - Logout.
  - A random session ID in `admin.json` is included in the cookie. Every new password gets a new ID, which logs out all sessions. (A counter would start over when `reset-admin` deletes the file.)
- **Protection:** a CSRF token on every POST (`@fastify/csrf-protection`), and rate limiting on login and on the wizard (`@fastify/rate-limit`).
- **Change admin password**, which logs out all other sessions.
- **`sambadrome reset-admin`** in the CLI from epic 02 (also run as `docker exec sambadrome reset-admin`): deletes `admin.json`, logs out all sessions and returns to setup mode.
- **Dashboard** with links to the coming pages for users and shares.
- **Tests:**
  - Route tests with Fastify's `inject`: setup flow, wrong token, login, wrong password, rate limiting, CSRF, session expiry and redirects when logged out.
  - An integration test of the wizard against the container.

## Out of scope

- Pages for users, shares and access (epic 04).
- Status and audit log (epic 05).
- TLS in the image (open question in VISION.md, not part of v1 unless decided).
- Several administrators and OIDC (later).

## Done when

- [x] A fresh container is in setup mode, and the setup token appears in `docker logs`.
- [x] Without the correct token, the admin password cannot be set.
- [x] After the wizard, every page except `/login` requires login, and `/setup` is no longer reachable.
- [x] Login, logout, session expiry and change password work as described in VISION.md.
- [x] `reset-admin` returns to setup mode with a new token without touching shares, users or SMB passwords.
- [x] Every POST without a valid CSRF token is rejected, and repeated failed logins are rate limited.
- [ ] Route tests and integration tests pass in CI. (Passes locally. CI has not run yet.)

## Questions to settle when planning

- UI language: settled, English only. The texts are written directly in the page templates in `src/views/`. Only short messages about a form that was just sent, and the error messages that the command line shows too, come from the code.
- LAN port: settled (D2). `compose.example.yaml` keeps publishing the web UI on `${LAN_IP}:8445`, and the README explains that the password is then unencrypted and shows a reverse proxy with TLS. `compose.example.yaml` refuses to start without `LAN_IP`.
- Rate limit: settled (D3). 10 failed attempts in 15 minutes from one address block that address, and 100 in total block new logins for everyone until the 15 minutes are over. Logged-in sessions are not affected and a restart clears the block. It applies to login, the wizard and changing the admin password.

## References

- VISION.md: "Authentication", "Security", "Tech stack".

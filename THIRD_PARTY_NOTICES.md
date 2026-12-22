# Third-party notices

The project's own code is MIT licensed (see `LICENSE`). The Docker image also contains third-party software under its own licenses. Source code for the Alpine packages is available from Alpine's aports repository, https://gitlab.alpinelinux.org/alpine/aports.

| Software | License | Source |
|---|---|---|
| Alpine Linux base system | Various, mainly GPL-2.0-only and MIT (for example BusyBox GPL-2.0-only, musl MIT, apk-tools GPL-2.0-only) | Alpine packages |
| Samba (`samba-server`, `samba-common-tools`) | GPL-3.0-or-later | Alpine package |
| Node.js (`nodejs`) | MIT, with bundled third-party components under their own licenses (see the LICENSE file shipped with Node.js) | Alpine package |
| s6-overlay and the skarnet suite it uses (skalibs, execline, s6, s6-rc, s6-linux-init) | ISC | Alpine packages |
| sudo | ISC, with parts under other permissive licenses | Alpine package |
| wsdd | MIT | Alpine package |
| Python (`python3`), used by wsdd | PSF-2.0, with bundled third-party components under their own licenses | Alpine package |
| Avahi (`avahi`) | LGPL-2.1-or-later | Alpine package |
| zod | MIT | npm package, in `/app/node_modules` |
| Fastify and the npm packages it uses | MIT, ISC and BSD-3-Clause | npm packages, in `/app/node_modules` |
| @fastify/secure-session, @fastify/csrf-protection, @fastify/rate-limit and the npm packages they use | MIT, BSD-3-Clause, ISC and Apache-2.0 | npm packages, in `/app/node_modules` |
| sodium-native, with libsodium | MIT, libsodium ISC | npm package, in `/app/node_modules` |
| Eta | MIT | npm package, in `/app/node_modules` |
| Pico CSS | MIT | `/app/public` |
| htmx | 0BSD | `/app/public` |
| Lucide icons, copied into `src/views/icon.eta` | ISC | `/app/src/views/icon.eta` |
| tzdata | Public domain | Alpine package |

The complete list of installed packages and their licenses can be printed with `docker run --rm --entrypoint apk ghcr.io/hendrikwhansen/sambadrome:edge list --installed`. This file is completed before v1.0 (epic 08).

# Third-party notices

The project's own code is MIT licensed (see `LICENSE`). That license covers only the project's own code. The Docker image also contains third-party software under its own licenses, listed below.

**If you pass on the image, or a changed version of it,** you must also follow the licenses of the software in it. For example, Samba is under the GPL-3.0, which gives those who receive it a right to its source code. Source code for the Alpine packages, with Alpine's changes, is available from Alpine's aports repository, https://gitlab.alpinelinux.org/alpine/aports. The npm packages have their license texts in `/app/node_modules`, except `abstract-logging` (MIT), which only links to its license in its `Readme.md`.

| Software | License | Source |
|---|---|---|
| Alpine Linux base system | Various, mainly GPL-2.0-only and MIT (for example BusyBox GPL-2.0-only, musl MIT, apk-tools GPL-2.0-only) | Alpine packages |
| Samba (`samba-server`, `samba-common-tools` and Samba's own libraries, such as `samba-libs`, `ldb` and `libwbclient`) | GPL-3.0-or-later, the libraries also LGPL-3.0-or-later | Alpine packages |
| Node.js (`nodejs`) | MIT, with bundled third-party components under their own licenses (see the LICENSE file shipped with Node.js) | Alpine package |
| s6-overlay (with s6-overlay-helpers) and the skarnet suite it uses (skalibs, execline, s6, s6-rc, s6-linux-init, s6-portable-utils, s6-linux-utils, s6-dns, s6-networking, utmps) | ISC | Alpine packages |
| wsdd | MIT | Alpine package |
| Python (`python3`), used by wsdd | PSF-2.0, with bundled third-party components under their own licenses | Alpine package |
| Avahi (`avahi`) | LGPL-2.1-or-later | Alpine package |
| Libraries that Samba uses: talloc, tdb and tevent | LGPL-3.0-or-later | Alpine packages |
| Other libraries under the GPL or LGPL, used by Samba, Avahi, Python and Node.js: readline and gdbm (GPL-3.0-or-later), GnuTLS, libtasn1 and libintl (LGPL-2.1-or-later), nettle, libidn2, libunistring and GMP (GPL-2.0-or-later or LGPL-3.0-or-later), acl (LGPL-2.1-or-later and GPL-2.0-or-later), libgcc and libstdc++ (GPL-2.0-or-later and LGPL-2.1-or-later), xz (partly GPL and LGPL) | As listed | Alpine packages |
| Other libraries and data under permissive licenses, such as OpenSSL (Apache-2.0), ICU (ICU), SQLite (public domain), OpenLDAP and LMDB (OLDAP-2.8), Cyrus SASL (BSD), CUPS (Apache-2.0), D-Bus (AFL-2.1 or GPL-2.0-or-later), Linux-PAM (BSD-3-Clause), ncurses (X11) and ca-certificates (MPL-2.0 and MIT), and others under MIT, BSD, Zlib and similar licenses | As listed | Alpine packages |
| zod | MIT | npm package, in `/app/node_modules` |
| Fastify and the npm packages it uses | MIT, ISC and BSD-3-Clause | npm packages, in `/app/node_modules` |
| @fastify/secure-session, @fastify/csrf-protection, @fastify/rate-limit and the npm packages they use | MIT, BSD-3-Clause, ISC and Apache-2.0 | npm packages, in `/app/node_modules` |
| sodium-native, with libsodium | MIT, libsodium ISC | npm package, in `/app/node_modules` |
| Eta | MIT | npm package, in `/app/node_modules` |
| htmx | 0BSD | `/app/public` |
| Lucide icons, copied into `src/views/icon.eta` | ISC | `/app/src/views/icon.eta` |
| tzdata | Public domain | Alpine package |

The complete list of the installed Alpine packages and their licenses can be printed with `docker run --rm --entrypoint apk ghcr.io/hendrikwhansen/sambadrome:edge list --installed`. The signed SBOM of each version lists the npm packages too.

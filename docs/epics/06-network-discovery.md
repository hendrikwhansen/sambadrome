---
id: "06"
title: Network discovery
milestone: v0.4
depends_on: ["02", "03"]
status: planned
---

# 06 Network discovery

## Goal

Let clients find the server on the network without typing its address. After this epic, Windows shows it under "Network" through WS-Discovery, and macOS and Linux show it through mDNS/Bonjour. Discovery is opt-in, because it needs host networking. Docker then no longer limits which addresses the ports are on, so posh-samba keeps its services on the LAN itself.

## Starting point

What epics 02–05 left for this epic:

- The `[global]` section is fixed text in three places: `src/samba/smb-conf.ts`, `rootfs/etc/samba/smb.conf` and `global_section` in `smbctl`. `smbctl apply` refuses every `[global]` line that is not in its copy, and `test/unit/image-files.test.ts` checks that the three are the same.
- `smb.conf` is rendered both at startup (`src/startup.ts`) and at every change (`src/samba/transaction.ts`), by the web UI and by the CLI. All of them must write the same LAN address.
- `smbctl` runs through `sudo`, so it cannot be expected to see the container's environment variables.
- The web UI already has `WEBUI_ADDRESS` (default `0.0.0.0`) and `WEBUI_PORT` (default `8080`) in `src/settings.ts`. An address that does not exist in the container is not caught at startup: the web UI fails and is restarted over and over, while `smbd` runs.
- Every service in `user-bundles.d/user/contents.d` starts with the container. There is no optional service yet.

Tried in containers with Alpine 3.25 while writing this epic:

- **`wsdd2` is not in Alpine 3.25.** `wsdd` 0.9 (MIT) and `avahi` 0.9-rc5 (LGPL-2.1-or-later) are, for both `x86_64` and `aarch64`. `wsdd` is written in Python and adds about 38 MB to an image of about 130 MB. Avahi adds about 1 MB.
- `smbd` with `interfaces = <IPv4 address>` and `bind interfaces only = yes` listens on that address only. **`testparm` also accepts an address or interface that does not exist.** `smbd` then crashes (address) or runs without listening at all (interface name).
- `wsdd2` can be built from Debian's source with a small fix, and is only about 70 kB. But it listens on port 3702 on every address, also when it is given an interface, and its repositories on GitHub are gone.
- `wsdd` runs without root and listens only on the address it is given and its multicast group (UDP 3702 and TCP 5357). With an interface that does not exist, it keeps running and does nothing.
- Avahi runs without D-Bus and drops root by itself. With `allow-interfaces` it only uses that interface, but **its socket is still bound to UDP 5353 on every address**. Alpine's package also announces SSH and SFTP, which the image does not have.
- With more than one Avahi on the same network, as when the host runs its own, the second one kept changing its name because of conflicts and was not found. A second `wsdd` fails because TCP 5357 is in use.
- A container on the same Docker network finds the server with `avahi-browse`, so mDNS can be tested automatically.

## Scope

- **Packages:** add `avahi` and `wsdd` from Alpine to the image for both architectures, and list them and Python in `THIRD_PARTY_NOTICES.md`.
- **Settings:** environment variables for discovery (off by default) and for the LAN address, validated in `src/settings.ts` like the others.
- **Binding to the LAN:** when the LAN address is set, also with discovery off:
  - `smb.conf` gets `interfaces = <LAN address>` and `bind interfaces only = yes`.
  - The web UI listens on the LAN address, unless `WEBUI_ADDRESS` says otherwise.
- **`smbctl apply`** demands the address that was checked at startup: with a LAN address, exactly these two extra `[global]` lines with that address, and without one, neither of them. `init-samba` writes the address to a file that only root can change. This changes a script that runs as root and must be called out. The sudoers rule does not change.
- **Startup check:** the container stops with a clear error when discovery is on without a LAN address, and when the LAN address is not on any interface in the container. The second error mentions `network_mode: host`, because a missing one is the likely cause.
- **Discovery services under s6:**
  - They only run when discovery is on. Otherwise there are no extra processes.
  - They run without root, use only the LAN interface and are restarted if they stop. If they fail, `smbd` and the web UI keep running.
  - Both announce the same server name. Avahi announces only SMB on port 445, and Alpine's SSH and SFTP files are removed. Share names and user names are never announced.
- **Dashboard:** one line that says whether discovery is on, and the name, the address and the protocols.
- **Documentation:**
  - A compose example with `network_mode: host`, without `ports:` and with a `WEBUI_PORT` that is not likely to be taken.
  - What host networking means: which ports are used (TCP 445, the web UI's port, UDP 3702, TCP 5357 and UDP 5353), that the host's firewall now applies to them, and that Avahi's socket is on every address.
  - What to do when the host already runs Avahi or a WS-Discovery daemon.
  - How the reverse proxy example changes: a proxy in another container can no longer use the name `posh-samba`, and `TRUSTED_PROXY` may need another address.
  - VISION.md, the README and CLAUDE.md are brought up to date.
- **Tests:**
  - Unit tests for the settings and for the `smb.conf` renderer with and without a LAN address. The three copies of `[global]` are still compared.
  - Integration tests that `smbctl apply` refuses other values, such as `0.0.0.0`, several addresses, an interface name, only one of the two lines and extra settings on the line.
  - Integration tests with a fixed address on a Docker network: which addresses and ports are listened on, that changes from the web UI and the CLI keep the binding, that another container finds the server with mDNS, and that the services do not run when discovery is off.
  - Integration tests for both startup errors.
  - A check by hand from Windows and macOS against a Linux host with host networking. It needs a host where port 445 is free.

## Out of scope

- Time Machine (`vfs_fruit` and the Avahi `adisk` service). See "Later" in the [epic overview](README.md).
- NetBIOS and `nmbd`.
- Discovery across subnets or VLANs, such as an mDNS reflector.
- Finding other servers. posh-samba only announces itself.
- Turning discovery on or off in the web UI. It depends on how the container is started.

## Done when

- [ ] With discovery off and no LAN address set, the image behaves as before, with the same ports and no extra processes.
- [ ] With a LAN address set, `smbd` and the web UI listen only on that address, also after a change from the web UI or the CLI.
- [ ] With discovery on, `wsdd` listens only on the LAN address and its multicast group, and Avahi announces and answers only on the LAN interface.
- [ ] With discovery on and host networking, the server appears under "Network" in Windows and in Finder on macOS, and opening it there leads to the shares. This is checked by hand.
- [ ] The container refuses to start, and says why, when discovery is on without a LAN address or the LAN address does not exist in the container.
- [ ] `smbctl apply` still refuses every `[global]` line that posh-samba does not write itself.
- [ ] The image builds for `linux/amd64` and `linux/arm64` with both daemons, and `THIRD_PARTY_NOTICES.md` lists them.
- [ ] VISION.md, the README and CLAUDE.md describe discovery, host networking and the new environment variables.
- [ ] Tests pass in CI.

## Questions to settle when planning

- Which WS-Discovery daemon: settled, `wsdd` from Alpine. It stays on the LAN address, and Alpine maintains the package. The price is Python, which makes the image about 38 MB larger for everyone, also with discovery off.
- Host networking or macvlan as the documented setup? This is an open question in VISION.md. (Recommendation: host networking, because with macvlan the host itself cannot reach the server without extra setup. The startup check only looks for the address in the container, so macvlan is not blocked.)
- Is the LAN given as an address or as an interface name? (Recommendation: an IPv4 address in the variable `LAN_IP`, the same name as in `.env`. posh-samba finds the interface for Avahi. IPv6 is not supported at first.)
- One switch, or one per protocol? Some hosts already run Avahi. (Recommendation: one variable, `DISCOVERY`, with the values `off`, `all`, `wsd` and `mdns`.)
- Which name is announced? (Recommendation: the host name, which with host networking is the host's own, and an optional variable to choose another one. The name is validated, because it ends up in Avahi's configuration.)
- How `smbctl` knows the right LAN address: settled, `init-samba` writes the checked address to `/run/posh-samba-network/lan-address`, which only root can change, and `smbctl apply` demands exactly that address. Without the file it refuses both lines.
- How are the services left out when discovery is off? (Recommendation: decide it before s6-rc builds its list of services, with s6-overlay's `S6_STAGE2_HOOK`, so that no supervisor process is left either. To be tried first.)
- What happens if the LAN address is not ready yet when the host starts? (Recommendation: the container stops, and Docker's `restart: unless-stopped` tries again.)
- Discovery on the dashboard: settled, one line with the name, the address and the protocols, or that discovery is off. It comes from the settings and does not say whether other machines find the server. The line in the container's log at startup is still written.

## References

- VISION.md: "Protocols and network discovery", "Network discovery and Docker networking", "At startup", "Tech stack" (Network discovery), "Security" (Network, Host networking), "Open questions".
- CLAUDE.md: "Rules that must not be broken" (`smbctl`, validating twice).
- Epic 02 and `tasks/02-overview.md`: why `smbctl apply` only accepts the exact lines posh-samba writes.
- Epic 03: `WEBUI_ADDRESS`, `WEBUI_PORT` and `TRUSTED_PROXY`.

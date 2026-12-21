# 06 Network discovery — task overview

Source: `docs/epics/06-network-discovery.md`
Context files: `VISION.md`, `CLAUDE.md`, `docs/epics/README.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [06.1](06.1-smb-conf-lan-binding.md) | LAN binding in smb.conf and smbctl | – | `renderSmbConf` can bind `smbd` to one address, and `smbctl apply` demands exactly the address that root has written down (D6, a called-out `smbctl` change). |
| [06.2](06.2-lan-address.md) | Keep SMB and the web UI on LAN_IP | 06.1 | With `LAN_IP` (D2), SMB and the web UI only listen there, also after every change, and the container stops at once when it does not have the address (D5). |
| [06.3](06.3-ws-discovery.md) | WS-Discovery for Windows | 06.2 | `DISCOVERY=wsd` (D3) and `SERVER_NAME` (D4) with `wsdd` under s6, and no extra process when discovery is off. |
| [06.4](06.4-mdns.md) | mDNS for macOS and Linux | 06.3 | `DISCOVERY=mdns` and `all` (D3) with Avahi, which announces only SMB and only the LAN address. |
| [06.5](06.5-dashboard-line.md) | Discovery on the dashboard | 06.4 | One line with the name, the address and the protocols, or that discovery is off (D7). |
| [06.6](06.6-documentation.md) | Compose example and documentation | 06.5 | `compose.discovery.example.yaml` for host networking (D1), the README, VISION.md, CLAUDE.md and the epics, and the steps for the check by hand. |
| [06.7](06.7-open-low-findings.md) | Fix the open low findings | 06.6 | The five low findings left open in 06.1, 06.2, 06.3, 06.4 and 06.6. |

Scripts that run as root are changed in 06.1 (`smbctl`), 06.7 (`smbctl`, a stricter check of the LAN address only), 06.2 (`init-samba`), 06.3 (`init-samba` and the new `stage2-hook`) and 06.4 (both). The sudoers rule does not change.

The code in the tasks was tried in a prototype outside the repository, on `linux/amd64`. All integration tests passed there, including the new files of 06.1–06.4, and so did the existing smoke test. The new unit tests and the README were not part of it. The test of `DISCOVERY=mdns` in 06.4, the test without `LAN_IP` in 06.2 and the reserved names in 06.3 and 06.4 were added after the first plan review and have not been run. That review also started an image with the code on the host network of a Docker Desktop virtual machine, and everything listened where the tasks say.

## Decisions

- D1: Which network setup should the documentation describe for discovery? → Host networking. The container uses the host's own address. Macvlan is not documented as a setup.
- D2: How should the administrator tell posh-samba which network it must stay on? → An IPv4 address in `LAN_IP`, the same name and value as in `.env`. posh-samba finds the interface itself. If `LAN_IP` is passed into a container without host networking, it stops with an error.
- D3: One switch or per protocol? → One variable, four values: `DISCOVERY=off|all|wsd|mdns`, default `off`.
- D4: Which name should the server be shown with? → The host name, can be changed with the optional variable `SERVER_NAME` (letters, digits and `-`).
- D5: What should happen if the LAN address is not ready yet when the container starts? → Stop at once with an error. Docker's `restart: unless-stopped` tries again.
- D6: How strict should `smbctl` be about the LAN address in a new `smb.conf`? → Demand the checked address. At startup, root writes the checked address to a file that the web UI cannot change. With a LAN address, `smb.conf` must have exactly that one, and without one, none is accepted. This replaces the epic's wording "both or neither", so the epic must be updated.
- D7: Should the web UI show whether discovery is on, and under which name? → Yes, one line on the dashboard: the address, the name and the protocols, from the settings. It does not show whether other machines actually find the server. The line in the container's log at startup is still written. This differs from the epic's recommendation, so the epic must be updated.

## Assumptions

LAN address and `smbctl`:

- `LAN_IP` refuses addresses that cannot be the server's own on a LAN: `0.x`, `127.x`, and everything from `224.0.0.0` up (multicast, reserved and broadcast).
- `WEBUI_ADDRESS` still wins over `LAN_IP` for the web UI, also when it is `0.0.0.0`. An address there that does not exist is still not caught at startup, because the epic only mentions it as a fact.
- The error for a missing address also lists the addresses that the container has.
- The checked address is in `/run/posh-samba-network/`, which root owns, and not in `/run/posh-samba`, which `webui` owns. The interface is looked up again at every start, because its name can change.
- The container's log gets one line about the LAN address and interface, and one about discovery when it is on.

Discovery:

- The services are left out with `S6_STAGE2_HOOK`, as the epic recommends. The hook gives one more info line in the log at every start.
- Values of `DISCOVERY` are exact and lower case. Anything else, such as `true` or `ALL`, stops the container.
- On top of D4, the name is 1–63 characters and does not start or end with `-`, because it becomes a DNS name. Only the part of the host name before the first dot is used, and a host name that does not fit stops the container and asks for `SERVER_NAME`. With discovery off, `SERVER_NAME` is ignored. Upper and lower case are kept.
- Avahi announces only the address in `LAN_IP`, also when the interface has more. It starts as root and drops root itself. `wsdd` never runs as root.
- posh-samba does not detect other discovery daemons on the host. `wsdd` and Avahi write the problem to the log, and the README explains what to do.
- The packages add the system accounts `avahi` and `wsdd`, so 06.3 and 06.4 add them to the reserved user names. They can no longer be used for SMB users. An existing `config.json` with such a user stops the container with an error such as `users[1].name: is a reserved name`, which gives the position in the file and not the name. This is accepted, because nothing has been released yet.
- `EXPOSE` in the Dockerfile stays `445 8080`. It has no effect with host networking.

Dashboard:

- The line is always there, also when discovery is off. It is not part of the refresh every 10 seconds, and has no link or button. `posh-samba status` does not show it.

Tests and documentation:

- Both protocols are tested in CI with a small Node.js script in another container (`test/integration/probe.ts`), and not with `avahi-browse`. This also covers WS-Discovery.
- The tests use random parts of `198.18.0.0/15`, which is reserved for tests, so they do not collide with a real network.
- The compose example is a file of its own, `compose.discovery.example.yaml`, with `WEBUI_PORT: "8445"`. `compose.example.yaml` stays the default.
- With a reverse proxy, the README suggests `WEBUI_ADDRESS` on the gateway of the proxy's network, which keeps the unencrypted web UI off the LAN. The network then needs a `gateway:` of its own in the compose file, because Docker otherwise chooses another address.
- The check by hand from Windows and macOS is left to the owner, with the steps in 06.6. Its item in the epic stays open. It is the only test with real clients on a real LAN.
- `VISION.md`, `docs/epics/README.md` and the epic have uncommitted changes from the preparation of the epic. The tasks build on them, so they should be committed before the run.
- No new npm dependency.

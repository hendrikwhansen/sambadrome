---
id: "06"
title: Network discovery
milestone: v0.4
depends_on: ["02"]
status: planned
---

# 06 Network discovery

## Goal

Let clients find the server on the network without typing its address. Windows shows it under "Network" through WS-Discovery, and macOS and Linux through mDNS/Bonjour. Discovery is opt-in, because it needs host networking, and posh-samba must then keep the services on the LAN itself.

## Scope

- **Check packages first:** confirm that `wsdd2` and Avahi exist in the chosen Alpine release for both `linux/amd64` and `linux/arm64`. If `wsdd2` does not, use `wsdd` and record the choice in VISION.md.
- **Switch:** discovery is enabled with an environment variable (for example `DISCOVERY=true`) and is off by default.
- **s6 services** for `wsdd2` and `avahi-daemon`. They only start when discovery is enabled.
- **Avahi:** a service file that announces SMB on port 445 with the server's name.
- **Binding to the LAN in host networking:**
  - The interface or address is set with an environment variable.
  - The `smb.conf` renderer adds `interfaces = <LAN interface>` and `bind interfaces only = yes`.
  - `smbctl apply` only accepts the `[global]` lines it knows, so its check must be extended with `interfaces` and `bind interfaces only`, with validation of the value.
  - The web UI listens only on the LAN address.
  - `wsdd2` and Avahi only use the LAN interface.
- **Startup check:** with discovery enabled and no LAN interface set, the container stops with a clear error, so it never listens on every interface by mistake.
- **Documentation:** a compose example with `network_mode: host` and a section on what host networking means for ports and security.
- **Tests:**
  - Unit tests for the `smb.conf` renderer with and without discovery.
  - An integration test that the services start when discovery is enabled and do not start when it is off.
  - Manual check from Windows and macOS. Multicast cannot be tested in CI.

## Out of scope

- Time Machine (`vfs_fruit` and the Avahi `adisk` service). That is listed under "Later" in VISION.md.
- NetBIOS (`nmbd`). It stays off.
- Macvlan as the documented setup, unless that is the decision below.

## Done when

- [ ] With discovery off, the image behaves exactly as before, with the same ports and no extra processes.
- [ ] With discovery on and host networking, the server appears under "Network" in Windows and in Finder on macOS. This is checked by hand.
- [ ] With discovery on, `smbd`, the web UI, `wsdd2` and Avahi listen only on the chosen LAN interface. `ss -tulpn` on the host shows this.
- [ ] With discovery on and no LAN interface set, the container refuses to start and says why.
- [ ] The documentation and VISION.md describe how to enable discovery.

## Questions to settle when planning

- Host networking or macvlan as the documented setup? (Open question in VISION.md. Recommendation: host networking, because macvlan makes the server unreachable from the host itself without extra setup.)
- Should the LAN be given as an interface name (`eno1`) or as an IP address? (Recommendation: IP address, as in the bridge setup, from which posh-samba finds the interface.)

## References

- VISION.md: "Protocols and network discovery", "Network discovery and Docker networking", "Security" (Host networking).

# Epics

The epics break [VISION.md](../../VISION.md) into milestones. Each epic is a coherent feature that can be planned as tasks of one commit each.

| Epic | Title | Milestone | Depends on |
|---|---|---|---|
| [01](01-foundation.md) | Foundation | v0.1 | – |
| [02](02-samba-engine-and-cli.md) | Samba engine and CLI | v0.1 | 01 |
| [03](03-web-ui-and-authentication.md) | Web UI and authentication | v0.2 | 02 |
| [04](04-user-and-share-management.md) | User and share management | v0.2 | 02, 03 |
| [05](05-status-and-audit-log.md) | Status and audit log | v0.3 | 04 |
| [06](06-network-discovery.md) | Network discovery | v0.4 | 02, 03 |
| [09](09-ease-of-use.md) | Ease of use | v0.5 | 03, 04, 05, 06 |
| [07](07-hardening.md) | Hardening | v1.0 | 04, 05, 06, 09 |
| [08](08-publish-image.md) | Publish the image | v0.6 | 07 |
| [11](11-time-machine.md) | Time Machine shares | v0.7 | 04, 06, 07, 08 |
| [12](12-storage-roots.md) | Multiple storage roots | v0.8 | 04, 07, 08, 11 |
| [13](13-flexible-shares.md) | More flexible shares | v0.8 | 04, 07, 08, 11, 12 |
| [10](10-v1-release.md) | v1.0 release | v1.0 | 07, 08, 11, 12, 13 |

Epic 06 only depends on 02 and 03 (the web UI must also stay on the LAN), so it can be done in parallel with 04 and 05.

The table is in the order the epics are done. Epic 09 was added after 06 and comes before 07, so that hardening covers the final web UI. Epic 10 was split from 08, so that a published version is tested on a real server before v1.0. Epic 11 was added after 10 but comes before it, so that v1.0 includes Time Machine shares. Epic 12 was added after 11 and also comes before 10, because it changes `compose.yaml`, `config.json` and what runs as root. Epic 13 was added after 12 and comes before 10 for the same reason: it changes `config.json` and what `smbctl` accepts.

## Breaking an epic into tasks

Tasks are written to `tasks/` and numbered after the epic, for example `tasks/02.1-config-schema.md`. With the `mine-skills` plugin:

```
/plan-tasks docs/epics/02-samba-engine-and-cli.md, in support of VISION.md, tasks in tasks/
```

Each epic has a section "Questions to settle when planning". Settle those first.

## Later (not yet epics)

From "Roadmap" in VISION.md. These become epics when they are planned:

- Recycle bin (`vfs_recycle`)
- Config export and import
- OIDC login, for example Authelia behind a reverse proxy
- Separate UIDs per user
- SFTP and WebDAV
- TLS in the image
- A mirror on Docker Hub

---
id: "12"
title: Multiple storage roots
milestone: v0.8
depends_on: ["04", "07", "08", "11"]
status: planned
---

# 12 Multiple storage roots

## Goal

Let the files of the shares be on several disks or paths. After this epic, the administrator lists the places where files are stored in `compose.yaml`, because that is infrastructure, and chooses one of them when a share is created. With only one place, nothing is asked and Sambadrome works as today.

Three situations it is for:

- The files are on another disk than the one with `compose.yaml`.
- The server has several disks, each mounted at its own path.
- Only some of the files are backed up, for example with restic. A backup program can then take a whole storage root by its path on the host, without a list of shares to keep up to date.

A "storage root" is a folder on the host that is mounted in the container and holds the folders of shares. It has nothing to do with the user `root`. The web UI and the command line call it "storage".

## Starting point

- All shares are in `/shares`. The path is fixed in `smbctl` (which runs as root), the `smb.conf` renderer, `init-samba`, the service layer, the messages and the web UI. `path` in `config.json` is relative to it.
- **One other place already works, without this epic:** `- /mnt/disk1/shares:/shares` in `compose.yaml` puts all files on another disk. The README does not say so.
- **A second disk can be mounted below `/shares`**, such as `- /mnt/disk2:/shares/disk2`, and a share can use the folder `disk2/films`. It works, but the administrator must know the path and type it, and Sambadrome shows nothing about it.
- `config.json` refuses unknown fields, so an older version stops at startup when the file has a new one.
- `smbctl` refuses every folder that is not really inside `/shares`. It checks this again in each subcommand, because it does not trust the web process.
- `share-setaside` renames a folder within its parent, so deleting files works the same on every disk.
- At startup there is a warning when the folder of a share does not exist ("Is a disk not mounted?"). The container still starts.
- The check of free space for a Time Machine share already looks at the disk that the share's folder is on.

Tried in containers with Alpine 3.25 on Docker Desktop, while writing this epic:

- **A root that is not mounted is dangerous.** Without a mount, root can create `/storage/typo` in the container's own layer. Files there are lost when the container is deleted. Only a real mount point may therefore count as a root.
- **Two roots can be the same files.** With one volume at `/shares` and a folder in it at `/storage/media`, `/shares/media` and `/storage/media` were the same folder (same device and inode). `/proc/self/mountinfo` shows it: the same device number, and one path on the disk inside the other. Text comparison of the paths in the container does not.
- **Docker creates a host folder that does not exist**, and mounts it empty. With `create_host_path: false` in the long form of a volume, Docker Desktop created it anyway. That setting has not been tried on Linux.

## Scope

- **Roots in `compose.yaml`:** each folder mounted directly below `/storage` is a storage root, and the name of the folder is its name:

  ```yaml
  volumes:
    - ./config:/data/config
    - ./samba-state:/var/lib/samba
    - ./shares:/shares                    # the default. Can be left out when there are others
    - /mnt/disk1/files:/storage/files     # backed up
    - /mnt/disk2/media:/storage/media     # not backed up
  ```

  - `/shares` is still the default root, with the name `shares`. An existing `compose.yaml` works unchanged.
  - When there is a root below `/storage`, `/shares` only counts if it is mounted as well.
  - Names follow the same rule as share names, and are unique without regard to case. `shares` is reserved. An invalid name stops the container with an error that says which one.
  - Roots cannot be added or changed in the web UI or with the CLI. It takes a change of `compose.yaml` and a new container.
- **Deciding the roots:** `init-samba` finds them at startup, as root, from the mount points, and writes them to a file that only root can change, like the LAN address today. `smbctl`, the web UI and the CLI read that file.
- **Roots that overlap on the host** (the same folder, or one inside the other) stop the container with an error. Otherwise deleting the files of a share in one root could delete another share's files in the other.
- **Data model:** a share gets the field `storage` with the name of its root. It is only written for a root other than `shares`, so that a `config.json` that does not use this still works with an older version. `path` is relative to the root.
- **`smbctl`:**
  - `apply`, `share-mkdir`, `share-setaside` and `share-purge` work with every root in the file, and refuse everything outside them. The checks for links, mount points and shares that overlap apply across roots.
  - This extends a script that runs as root and must be called out. `docs/security.md` is updated in the same change.
- **A root that is gone:** when `config.json` names a root that is not there, for example because a line was removed from `compose.yaml`:
  - The container starts, and the shares in other roots work.
  - The affected shares are left out of `smb.conf` and are kept in `config.json`. They come back when the root does.
  - It is said in the container's log, on the dashboard, in the list of shares, on the page of the share and in `sambadrome status`.
  - Such a share can be deleted, but not its files. Nothing creates its folder somewhere else.
- **Web UI:**
  - With one root, the form for a new share is as today.
  - With several, the form has a required choice, "Storage", with the name of each root and the free space on it. Nothing is chosen beforehand, so that files do not end up on the wrong disk or outside the backup by accident.
  - The list of shares, the page of a share and the page for deleting it show the full path, such as `/storage/media/films`.
  - The dashboard shows each root with its free space when there are several.
  - It follows the approved design and works without JavaScript, on a phone and in dark mode. The mockups are updated.
- **Command line:**
  - `share add --storage <name>`. With several roots it is required, and the error lists them. With one it can be left out.
  - `share list` shows the root of each share.
  - `storage list` shows the name, the path in the container, the free space and the number of shares of each root.
- **Rules between shares:** whether two shares use the same folder, or one inside the other, is only compared within a root. A Time Machine share still has its folder for itself.
- **Messages** that tell the administrator to run a command "in the folder that is mounted at /shares" name the right root.
- **Documentation:**
  - A section in the README: all files on another disk (only the left side of `:/shares` changes), several roots, and adding a root later.
  - Backing up some of the roots, with restic as the example: which host paths to include, and that `config` and `samba-state` are always included.
  - A disk that is not mounted on the host when the container starts: what happens, and how to avoid that files are written to the system disk. For example, mount a folder on the disk instead of the disk itself.
  - What a root's file system must support: owners, permissions and extended attributes, and therefore not exFAT, for example.
  - Moving a share to another root by hand, without losing its files.
  - Comments in the compose examples, VISION.md, `docs/security.md`, `docs/time-machine.md` and CLAUDE.md.
- **Tests:**
  - Unit tests for the schema, finding the roots and overlaps in made-up `mountinfo` texts, the `smb.conf` renderer, the forms and the CLI.
  - Integration tests with several volumes: a share in each root used with `smbclient`, the same folder name in two roots, a Time Machine share outside `/shares`, and deleting the files in one root without touching the other.
  - Integration tests that `smbctl` refuses a root that is not in the file, `..`, links from one root to another, and a folder directly in `/storage` that is not mounted.
  - Integration tests for overlapping roots, an invalid name, and a root that is removed and comes back.
  - An installation from before this epic, with its `compose.yaml` and `config.json`, works unchanged.
- **Release v0.8.0** with the workflow from epic 08. It also has the deletion of a share's files (tasks 04.10 to 04.12), if that has not been released before.

## Out of scope

- Adding, changing or removing roots in the web UI.
- Mounting disks, formatting them or watching their health. The host does that.
- Moving a share to another root in Sambadrome. It is described as a manual step.
- Spreading one share over several disks, and copies between disks (RAID, mergerfs). The host can offer such a volume as one root.
- Making backups. Sambadrome only makes it easy to choose what to back up.
- Quotas for a root.
- Different owners (`PUID`/`PGID`) for different roots.

## Done when

- [ ] A `compose.yaml` and a `config.json` from before this epic work unchanged, and the web UI and the CLI ask nothing new.
- [ ] With several roots, a share can be created in each of them in the web UI and with the CLI, and used with `smbclient`. The root must be chosen.
- [ ] With only one root, also when it is not `/shares`, new shares use it without a question.
- [ ] Files never end up in the container's own layer because a root is not mounted.
- [ ] `smbctl` refuses every folder outside the roots, and the web process cannot add a root.
- [ ] Roots that overlap on the host stop the container with a clear error.
- [ ] When a root is gone, the other shares work, the affected ones are shown as unavailable, and they work again when the root is back.
- [ ] Deleting a share with its files deletes only its own folder, in the right root.
- [ ] The README describes another disk, several roots, backup of some of them, and a disk that is not mounted.
- [ ] VISION.md, `docs/security.md`, the README and CLAUDE.md are up to date.
- [ ] Tests pass in CI.
- [ ] Checked by hand on a Linux server with two disks, also with one of them not mounted when the container starts.

## Questions to settle when planning

Settled by the owner:

- Where are the roots defined: in `compose.yaml`, as it is infrastructure.
- What happens with one root: new shares use it, and nothing is asked.
- What happens with several: the root is chosen when the share is created.
- The default: as today, beside `compose.yaml`.

Open, with a recommendation:

- Before or after v1.0? (Recommendation: before, as v0.8. It changes `compose.yaml`, `config.json` and what runs as root, which should be stable from v1.0. Epic 10 is written for this.)
- Are the mounts below `/storage` enough, or should the roots also be listed in an environment variable? (Recommendation: only the mounts. There is then one place to change, and the two cannot disagree. The price is that a forgotten line is first noticed when a share needs it.)
- The word and the path: "storage" and `/storage`? (Recommendation: yes. "Root" is already used for the user `root` everywhere in the code and the documents.)
- Should a missing root stop the container, or only its shares? (Recommendation: only its shares. One broken disk should not take the others down.)
- Can Sambadrome tell that a disk is not mounted on the host, when Docker has mounted an empty folder in its place? (To be tried on Linux. Possible signs are that every share's folder in the root is missing, or a marker file that Sambadrome writes in each root. At least, creating a share in such a root should give a warning.)
- Should overlapping roots stop the container, or only give a warning? (Recommendation: stop it, as files could be lost.)
- What should Sambadrome do with a disk that is mounted below `/shares` today? (Recommendation: keep it working as now, and describe `/storage` as the better way.)
- Should the free space of the roots also be shown on the dashboard when there is only one? (Recommendation: yes if it is cheap, as it is useful there too.)

## References

- VISION.md: "Data model", "From data model to smb.conf", "Deployment", "Security".
- [docs/security.md](../security.md): "Deleting the folder of a share", "A web process that has been taken over" and "A link that is put into a share folder on the host".
- [Epic 04](04-user-and-share-management.md) for creating and deleting shares, [epic 11](11-time-machine.md) for the rules of Time Machine shares.

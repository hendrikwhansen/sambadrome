---
id: "11"
title: Time Machine shares
milestone: v0.7
depends_on: ["04", "06", "07", "08"]
status: planned
---

# 11 Time Machine shares

## Goal

Let a Mac back up to Sambadrome with Time Machine. After this epic, the administrator can create a share for Time Machine with a size limit, and choose it once on the Mac. With network discovery on, the Mac finds the share by itself. From then on the Mac backs up by itself whenever it is on the network, without anyone having to remember it. When the limit is reached, Time Machine deletes its oldest backups to make room, instead of filling the server's disk.

## Starting point

- `smb.conf` has no settings for Macs, so macOS does not accept a share as a Time Machine disk.
- `smbctl apply` only accepts the exact lines that Sambadrome writes itself. `[global]` is fixed text in three places: `src/samba/smb-conf.ts`, `rootfs/etc/samba/smb.conf` and `global_section` in `smbctl`.
- `config.json` refuses unknown fields. A version of Sambadrome from before this epic therefore stops at startup if the file has a new field.
- Two shares may use the same folder.
- There are no quotas: a user who can write to a share can fill the disk ([docs/security.md](../security.md)).

Tried in containers with Alpine 3.25 (Samba 4.23.15) and `smbclient`, without a Mac, while writing this epic:

- **No new packages are needed.** `fruit` and `streams_xattr` are in `samba-server`, which the image already has.
- **`fruit` must be on every share or none.** With it on one share only, `testparm` still succeeds but warns that mounting both kinds from a Mac "results in undefined behaviour". According to the manual, a Mac negotiates Apple's extensions on the first share it opens, for all of them. With `vfs objects = fruit streams_xattr` in `[global]`, the warning is gone, and other shares still report the real size of the disk.
- **An invalid limit removes the limit without an error.** `testparm` accepts `fruit:time machine max size = rubbish`, and also `1.5T`, and Samba then reports the whole disk. Sambadrome must validate the value itself, in both places.
- **The limit is only what Samba reports to the client.** Writing still works when the limit is passed.
- **A limit larger than the disk is reported as it is.** With `10T` on a disk of 1 TB, the client was told that more than 10 TB was free.
- Used space is the number of band files times the band size, added up for all Macs' backups in the share. Other files in the share are not counted.
- **Samba only counts backups in folders whose name ends in `sparsebundle`.** The same made-up backup in a folder that ends in `.backupbundle`, the name that macOS Catalina used, counted as 0 (Samba bug 14409). So does one without a readable `band-size` in its `Info.plist`.
- A changed limit only applies to new connections. A client that is already connected keeps seeing the old one.
- **`fruit` hides `._` files unless it is told not to.** A Mac puts such files next to others on a server without `fruit`. With the default settings, they were no longer in the list, and no client could open or create a file whose name starts with `._` (the manual says that this also breaks `rsync` for some files). They were still on the disk, unchanged. With `fruit:veto_appledouble = no`, every client saw, opened and created them as before. In both cases, the resource fork in an existing `._` file was offered to clients as part of the file it belongs to. A Mac may also convert such files, which `smbclient` cannot show.
- **On ext4, a file's extra information can be at most about 4 KB.** 3,000 bytes were stored, and 5,000 bytes were refused as a full disk. The files themselves and resource forks are not limited.
- **Renaming a file also renames its `._` file**, because Samba then knows that they belong together.
- **Avahi can announce Time Machine shares while the container runs.** In the image, with discovery on and the capabilities from the compose example, a second file in `/etc/avahi/services` with the service `_adisk._tcp` and the names of the shares was found from another container. Avahi noticed by itself when the file was added, changed and removed, without a restart or a signal, and SMB was still announced. Only root can write in that folder.

## Scope

- **Data model:** a share can be a Time Machine share, which always has a size limit in whole GB (1000³ bytes, as macOS shows them). The field is only written for those shares, so that a `config.json` without them still works with an older version. The limit is validated with zod. Changed by [epic 13](13-flexible-shares.md): the limit is optional. Without one, `config.json` has `timeMachine: true` in place of the limit.
- **`smb.conf`:**
  - The settings for Macs, for every share, also when there is no Time Machine share: `vfs objects = fruit streams_xattr`, `fruit:metadata = stream`, `fruit:nfs_aces = no` and `fruit:veto_appledouble = no`. The last one keeps existing `._` files visible and usable, and nothing deletes or empties them.
  - `fruit:time machine = yes` and `fruit:time machine max size`, in bytes, for the Time Machine shares.
- **`smbctl apply`** accepts exactly these lines, and only a limit in the format that Sambadrome writes. This changes a script that runs as root and must be called out. `docs/security.md` is updated in the same change.
- **Announcing the shares:** when `DISCOVERY` is `all` or `mdns`, Avahi also announces the Time Machine shares by name (`_adisk._tcp`), so that they appear in the Mac's Time Machine settings.
  - The announcement follows every change to the shares, and is right after a restart. Without a Time Machine share, nothing more is announced than today.
  - The names of other shares, of hidden Time Machine shares, and of users are still not announced.
  - `smbctl apply` writes Avahi's file, from the `smb.conf` it has just checked and installed. This extends a script that runs as root and must be called out.
  - If the announcement fails, the change to the share still applies, and backups still work.
- **Rules for a Time Machine share:**
  - It is chosen when the share is created. An existing share cannot become one, or stop being one, but its limit can always be changed. Changed by [epic 13](13-flexible-shares.md): Time Machine can be turned on and off for any share, when it is created and later.
  - It cannot be read-only.
  - Its folder cannot be the folder of another share, or be inside or above one. This is also checked when another share is created later, and when `config.json` is read.
  - It is meant for backups only, because other files are not counted. The form says so. Changed by [epic 13](13-flexible-shares.md): the share is an ordinary share that can also be used for other files. They still do not count towards a limit.
  - A changed limit disconnects nobody. A note says that it applies when the Mac has reconnected.
  - A warning when the limit is larger than the space that is free on the disk and what the share's backups already use, because the Mac is then told that there is more room than there is.
  - A warning when a new share's folder has other files than backups, because they do not count towards the limit.
  - A warning on the page of the share when Samba does not count a backup, because the limit then does not work for it.
- **Web UI:** a choice and a field for the limit on the form for a new share, the limit on the page for editing a share, and both on the list of shares and the page of the share. It follows the approved design and works without JavaScript, on a phone and in dark mode.
- **Command line:** options for `share add` and `share edit`, and the same information in `share list`.
- **Documentation:**
  - A guide in the README or `docs/`: create a user and a share for each Mac (several Macs can use one share, but then they share the limit and can reach each other's backups), choose it in Time Machine (without discovery, connect to it by its address in Finder first), turn on encryption, and allow backups on battery power. It says how to choose a size (about twice the data on the Mac is a good start) and that the first backup takes long.
  - What happens when the limit is reached, that it is not a hard limit, and that lowering it does not free space at once.
  - That the folder needs a file system with extended attributes.
  - That a backup over the network should not be the only copy of important files, and how to check that a backup can be restored.
  - The table "What a change means for connected clients" in VISION.md, and the README and CLAUDE.md. Before this epic, VISION.md and the README said that shares are never announced.
- **Tests:**
  - Unit tests for the schema, the `smb.conf` renderer, the forms and the command line. The three copies of `[global]` are still compared.
  - Integration tests that `smbctl apply` refuses other values, such as a limit without a number, with a decimal point or with extra settings on the line.
  - Integration tests with `smbclient` and a made-up backup (a `.sparsebundle` folder with an `Info.plist` and empty band files): the reported size and free space follow the limit, a changed limit applies to a new connection, and ordinary shares report the real disk.
  - Integration tests with discovery on, from another container on the same Docker network: a Time Machine share is announced, the announcement follows when a share is created, hidden and deleted and after a restart, and other shares and hidden ones are not announced.
  - The existing tests for ordinary shares still pass with the settings for Macs.
  - Integration tests that files which are already in a share are still there and unchanged with the settings for Macs, also `._` files like those a Mac makes, and that such files can still be created.
  - A check by hand with a real Mac, see "Done when".
- **Release v0.7.0** with the workflow from epic 08, so that the check with a real Mac can use a fixed version on a real server.

## Out of scope

- Backup of Windows and Linux machines. They can use ordinary shares.
- Hard quotas in the file system.
- Showing in Sambadrome when a Mac was last backed up, or warning when it is long ago. macOS shows this itself.
- Backup when the Mac is not on the local network. Remote access is a non-goal in v1.
- Backup of Sambadrome's own server.

## Done when

- [x] A Time Machine share with a limit can be created and its limit changed, in the web UI and on the command line.
- [ ] `testparm` gives no warning about `fruit`, and ordinary shares work as before from Windows, macOS and Linux.
- [x] Samba reports the limit as the size of a Time Machine share, and an invalid limit never reaches `smb.conf`.
- [x] `smbctl apply` still refuses every line that Sambadrome does not write itself.
- [x] With mDNS on, the visible Time Machine shares are announced and no other shares. With it off, nothing is announced.
- [x] A `config.json` from before this epic works unchanged, and so do the files in its shares.
- [ ] The guide describes the setup on the Mac, the limit and its risks. VISION.md, `docs/security.md`, the README and CLAUDE.md are up to date.
- [x] Tests pass in CI.
- [x] `ghcr.io/hendrikwhansen/sambadrome:0.7.0` is published.

Checked by hand with a real Mac on a supported version of macOS:

- [ ] The Mac accepts the share as a Time Machine disk, shows the limit as its size, and completes a first, encrypted backup.
- [ ] With discovery on, the share appears in the Mac's Time Machine settings by itself. Without discovery, it can be chosen after connecting to it by its address.
- [ ] After the Mac has been off the network and comes back, it makes the next backup by itself, without anyone opening the share.
- [ ] The backup that the Mac makes is a folder whose name ends in `.sparsebundle`, and the page of the share shows no warning about it.
- [ ] A file and a whole folder can be restored from the backup.
- [ ] With a small limit, Time Machine deletes the oldest backups when it is reached and goes on.
- [ ] When the container is restarted during a backup, the next backup succeeds.
- [ ] In an ordinary share with files that a Mac saved before this epic, the files open as before, and nothing is lost when the Mac changes, copies and deletes them.
- [ ] In an ordinary share, a file with more than 4 KB of extra information (for example a large custom icon or many tags) can be copied from the Mac, or the Mac says clearly what is lost.

## Questions to settle when planning

All are settled:

- The settings for Macs on every share always, or only when there is a Time Machine share: settled, always. They decide how a Mac's extra file information is stored, also in ordinary shares. If they came and went with the first and last Time Machine share, a Mac could lose sight of information it had stored. Existing `._` files were tried with `smbclient` and are kept. If the check with a real Mac shows a problem, the owner decides again.
- Is the limit required: settled, yes. Without one, a backup sooner or later fills the disk for all shares. Changed by [epic 13](13-flexible-shares.md): the limit is optional. Without one, every client sees the real disk.
- The unit of the limit: settled, whole GB as macOS shows them (1000³ bytes), written to `smb.conf` in bytes. Samba's own `G` is 1024³ bytes, and the Mac would then show another number than the one that was typed.
- How Time Machine is chosen on the form for a new share: settled, a checkbox in a row of its own, and the field for the limit appears below it.
- Can an existing share become a Time Machine share: settled, no, only a new one. Files that are already there would not be counted. Changed by [epic 13](13-flexible-shares.md): yes, and it can stop being one. No file in the folder is changed by it.
- Can the folder of a Time Machine share also be in another share: settled, no. Others could then change the backup, and other files would not be counted.
- One Mac per share, or several: settled, several are allowed, but the guide uses one share and one user for each Mac.
- Should a changed limit disconnect the Mac: settled, no, as it could interrupt a backup.
- Announcing the shares with mDNS (`_adisk._tcp`): settled, yes, when mDNS is on. The names of shares may be announced on the network, which changes the decision in epic 06. Only Time Machine shares are, because only they need it.
- Is a hidden Time Machine share announced: settled, no. It can still be connected by its address.
- Who writes Avahi's file: settled, `smbctl apply`. It needs no new input from the web process, the file and `smb.conf` cannot disagree, and it also runs at startup.
- Before or after v1.0: settled, before, as v0.7. Epic 10 comes after this epic.
- The other settings for Macs: settled, `fruit:metadata = stream` and `fruit:nfs_aces = no`, and none that delete or empty `._` files.
- The limit of about 4 KB on ext4: settled, the settings stay on for all shares, and the README explains it.
- A backup that Samba does not count, such as a `.backupbundle`: settled, the page of the share warns about it. Samba only counts `.sparsebundle` folders.
- The warning about free space and the backups that are there already: settled, they count. It comes only when the limit is larger than the free space and what the backups use, counted as Samba does.
- A new Time Machine share on a folder with other files: settled, it is created, with a warning that they do not count towards the limit. A folder with only earlier backups gives no warning.

## References

- VISION.md: "Features in v1", "Protocols and network discovery", "What a change means for connected clients", "Data model", "From data model to smb.conf", "Security".
- CLAUDE.md: "Rules that must not be broken" (`smbctl`, validating twice, `testparm`).
- Epic 06: discovery, and what is announced.
- `tasks/02-overview.md`: why `smbctl apply` only accepts the exact lines Sambadrome writes.
- Samba's manual page `vfs_fruit(8)`.

---
id: "13"
title: More flexible shares
milestone: v0.8
depends_on: ["04", "07", "08", "11", "12"]
status: planned
---

# 13 More flexible shares

## Goal

Make Time Machine something that is turned on and off for any share, and let older devices that only know the first version of SMB 2 use the shares.

After this epic:

- Time Machine can be turned on and off for a share, both when it is created and later. The share can still be used for ordinary files from Windows, macOS and Linux at the same time.
- Devices that know SMB 2.0.2 and nothing newer can use the server. SMB 1 is still refused.

## Starting point

### Older versions of SMB

SMB 1 is off in Samba by default, because it is old and has weak protection. Some old printers and scanners speak nothing else.

Tried in a container with the image's Samba and `smbclient`, while writing this epic:

- **The image's Samba can speak SMB 1.** With `server min protocol = NT1`, an SMB 1 client could save files, both anonymously and with a user. No new package is needed.
- **The version is agreed on before the client chooses a share**, so the setting is for the whole server and not for one share.
- **The other shares can still refuse SMB 1 clients.** With `preexec = test %R != NT1` and `preexec close = yes` on a share, SMB 1 was refused there, while SMB 2.1 and 3 worked. It means that Samba runs a command for every connection, and `smbctl` today refuses all such settings, because they can be misused to run commands as root.
- `server smb encrypt = required` on a share also refused SMB 1, but SMB 2.1 too, so it is too strict.
- **The oldest devices may need more:** a client that only knows NTLMv1 passwords was refused until `ntlm auth = ntlmv1-permitted` was set, which weakens the login for all users. Some devices may need NetBIOS (port 139), which is off. That was not tried.
- **There is a step between SMB 1 and what Sambadrome accepts: SMB 2.0.2**, the first version of SMB 2. Sambadrome demands 2.1 (`SMB2_10`) and refused a client that only knew 2.0.2. With `SMB2_02`, which is Samba's own default, the same client could save files, and SMB 1 was still refused. The log says nothing useful about a client that was refused for its version.
- **The owner's own scanner needs 2.0.2, and not SMB 1.** It is an HP LaserJet Pro from around 2015 with firmware from 2020. A capture of its connection test shows that it offers exactly two versions, `NT LM 0.12` (SMB 1) and `SMB 2.002`, and that Sambadrome refuses both. The same packet, sent to the image's Samba with `SMB2_02`, was answered with SMB 2.0.2. The login after that has not been tried with the device. HP's document "SMB Protocol Support for HP Printing Devices" lists several such models under SMB 2, but not under SMB 3.

SMB 1 opens more than a share: anyone who reaches port 445 can then talk SMB 1 to the server, also before logging in. The owner's scanner does not need it, so it is out of scope.

### Time Machine

Epic 11 made a Time Machine share a kind of its own: it is chosen when the share is created and cannot be changed, it must have a limit, and its folder is for backups only. Most of this is Sambadrome's rules and not Samba's:

| Today | Is there a technical reason? |
|---|---|
| "For backups from a Mac, and nothing else" | No. It is advice about the limit. Nothing stops a user with access from using the share for ordinary files today. |
| Cannot be turned on or off later | No. In `smb.conf` it is two lines on an ordinary share. |
| Must have a limit | No. It was chosen so that a backup does not fill the disk for all shares. |
| The folder cannot be used by another share | No. It was chosen because others could then change the backup, and because their files are not counted. |
| Cannot be read-only | **Yes.** The Mac must be able to write. |

**The limit is the real problem in a share with other files.** Samba tells every client, not only the Mac, that the disk has the size of the limit, and it only counts the backups.

Tried in a container with the image's Samba and `smbclient`, on a disk with about 900 GB free, while writing this epic:

- An ordinary share with a file was turned into a Time Machine share and back. The file was still there and could be read, and new ones could be saved.
- **Without a limit**, clients saw the real size of the disk and the real free space.
- **With a limit of 1 GB**, an ordinary client saw a disk of 1 GB. 1.2 GB of ordinary files did not change the free space it was shown.
- With a made-up backup of 900 MB as well, the client was told that 0.1 GB was free. `smbclient` could still save 1.2 GB. A program that looks at the free space first, as Windows Explorer probably does, may refuse. This must be tried with Windows.
- Samba turns on "durable handles" for a Time Machine share. According to Samba's source, it then also stops coordinating locks with programs on the server itself that use the same files.

Newer versions of macOS can set a "Disk Usage Limit" for a backup disk when it is added. It limits only the backup, and other clients still see the real disk. Users report that the choice is not always there, so it must be tried with a real Mac.

## Scope

### Time Machine as a setting

- **Turned on and off for any share**, when it is created, on the page for editing it, and with `share add` and `share edit`. Files and backups in the folder are never changed by it.
- **The share is still an ordinary share.** The texts in the web UI, the guide and VISION.md no longer say that it is for backups only.
- **The limit becomes optional:**
  - Without one, all clients see the real disk. The form says that the backups can then fill the disk, and recommends a limit on the Mac.
  - With one, the form says what it means for others: every client sees a disk of that size, and only backups count. It suits a share that is only for backups.
  - It can be added, changed and removed later.
- **Turning it on:**
  - It is refused for a read-only share, and a share with Time Machine cannot become read-only. The message says why.
  - With a limit, there is a warning when the folder has other files, as today. Without a limit, there is none.
  - The Mac needs a user with read/write access. The page says so when nobody has it.
- **Turning it off:** the backups stay in the folder, but the Mac can no longer back up there. The page says so, and tells how to remove the disk on the Mac.
- **Clients that are connected** only notice when they reconnect. Turning it on disconnects nobody, and a note says that it applies when they reconnect. Turning it off closes all connections to the share, so that the Mac does not go on with the old setting. The page says first that a running backup is interrupted.
- **Folders that overlap with another share** are refused, as today, whatever the other share is. Time Machine can therefore not be turned on for a share whose folder is the folder of another share, or inside or above it. The message names the other share.
- **Data model:** `config.json` can say that Time Machine is on without a limit. A file from before this epic, with `timeMachineGB`, works unchanged and means the same. Nothing new is written for shares that do not use it.
- **`smbctl`:** its check of `smb.conf` accepts Time Machine without a limit. It still refuses a limit without Time Machine, and every other form of it. This changes a script that runs as root and must be called out.
- **mDNS:** the announcement follows when Time Machine is turned on and off, with the rules from epic 11.
- **Deleting a share with its files** says that there are backups in the folder, also when Time Machine has been turned off.

### SMB 2.0.2 for older devices

- `server min protocol` is `SMB2_02` instead of `SMB2_10`, for the whole server and without a setting. It is Samba's own default.
- It changes one line in the fixed `[global]` section, in `src/samba/smb-conf.ts`, `rootfs/etc/samba/smb.conf` and `smbctl`. This changes a script that runs as root and must be called out.
- SMB 1 is still refused on all shares, and `smbctl` refuses an `smb.conf` that allows it.

### Documentation

- A section in the README about a printer or scanner that saves to a share, with a user of its own, such as `scanner`, that has access to only that share. It has the path to type on the device, and what to check when it fails, such as the version of SMB.
- VISION.md ("Data model", "From data model to smb.conf", "Security") and `docs/security.md` (what somebody on the LAN can do, and what remains) are changed in the same change as the code.
- `docs/time-machine.md`: one share for both backups and files, or one for each, and what the limit means in each case. The recommendation is still a share for each Mac when there is room for it, because everyone with write access to a shared one can delete the backups.
- Which versions of SMB are accepted, and what to look for on a device that only speaks SMB 1: a setting for SMB 2 or 3, or new firmware.
- The new fields and the effect of going back to an older version.

### Tests

- Unit tests for the schema, the `smb.conf` renderer, the forms, the CLI and the page of a share.
- Integration tests for Time Machine: turned on for a share with files, used by an ordinary client meanwhile, and turned off, with all files and backups unchanged. The size that clients see with and without a limit. The announcement follows. `smbctl` refuses a limit without Time Machine.
- Integration tests with `smbclient` that a client that only knows SMB 2.0.2 can use a share with a user and password, that one that only knows SMB 1 is refused, and that newer clients still work.
- Integration tests that `smbctl` refuses any other value of `server min protocol`.
- An installation from before this epic gets the same `smb.conf` as before, also with a Time Machine share, except for the line `server min protocol`.

### Release

- v0.8.0, together with epic 12 and tasks 04.10 to 04.12, with the workflow from epic 08. The owner pushes the tag.

## Out of scope

- **SMB 1.** Nobody has a device that needs it, so it could not be tried, and it is a risk for the whole server. It can be taken up again if somebody has one. "Older versions of SMB" above has what is known. It can also be refused on a share without running a command, with `invalid users = +sambadrome.%R` and a group for each version to refuse. That was tried with `smbclient`.
- NTLMv1 passwords and NetBIOS.
- **Anonymous access to a share.** There is still none. See "Why there is no anonymous access" below.
- A drop box, where files can be saved but not read or deleted.
- Groups of users.
- A limit that counts all files in a share, or quotas in the file system. Samba has no such limit for one folder.
- Moving backups between shares.

### Why there is no anonymous access

It was planned as a setting on a share, for devices that cannot log in, and was then taken out by the owner:

- Nobody needs it. Printers and scanners can normally send a user name and password, also the owner's. A user of its own with access to one share is safer and easier to explain.
- Windows 11 refuses it by default. It demands signing, which does not work with guest logins. See [Microsoft's description](https://techcommunity.microsoft.com/blog/filecab/accessing-a-third-party-nas-with-smb-in-windows-11-24h2-may-fail/4154300).
- It would extend what `smbctl` accepts as root, and change the rule "no guest access" in VISION.md.

It can be taken up again if somebody has a device that needs it, such as one that only knows NTLMv1 passwords. It could then be an optional field on the share. This was tried with `smbclient` and the image's Samba 4.23:

- With `guest ok = yes` and `valid users = nobody +smbusers` on a share, a client that sends no user name gets in, and every SMB user has at least the same access. With `nobody +smbusers` in `write list` too, they can also write. Other shares stay closed, and the list of shares too, with `restrict anonymous = 2`.
- `map to guest` must stay `never`. With `Bad User`, a user name that does not exist counts as anonymous, and Windows 11 (`net use`) then blocked an unknown user name on every share, also closed ones, with error 1272. With `never`, a device that demands a user name cannot be anonymous.
- A share with Time Machine must not be anonymous, also not through another share with an overlapping folder, as anyone on the network could then delete the backups.

## Done when

- [x] There is still no anonymous access to any share.
- [x] An installation from before this epic gets the same `smb.conf` as before, except for the line `server min protocol`.
- [x] Time Machine can be turned on and off for an existing share, in the web UI and with the CLI, and no file is changed by it.
- [x] A share with Time Machine on can be used for ordinary files, and without a limit every client sees the real disk.
- [x] A Time Machine share from before this epic works unchanged, with its limit.
- [x] A client that only knows SMB 2.0.2 can use the shares, and no client can use SMB 1 on any share.
- [x] VISION.md, `docs/security.md`, `docs/time-machine.md` and the README are up to date.
- [x] Tests pass in CI.
- [ ] Checked by hand with a real printer or scanner that only knows SMB 2.0.2, and saves to a share with a user name and password.
- [ ] Checked by hand with a real Mac and Windows on the same share: the Mac completes a backup, and Windows saves and opens files meanwhile, with and without a limit.

## Questions to settle when planning

Settled by the owner:

- There is no anonymous access. It was planned first, and taken out again (see "Out of scope").
- Time Machine is a setting that can be turned on and off, also for an existing share, and does not keep the share from being used for ordinary files. This replaces two decisions in epic 11: that only a new share can have it, and that the share is for backups only.
- The limit for Time Machine may be left out. On the command line it is `--time-machine <GB>`, `--time-machine no-limit` and `--time-machine off`.
- In `config.json`, `"timeMachine": true` is only written when there is no limit. `timeMachineGB` alone still means on with a limit.
- The folder of a Time Machine share may not overlap with another share's, as in epic 11. Time Machine is a setting on a share, so there is no need for two shares with the same folder.
- Connections are closed when Time Machine is turned off, but not when it is turned on.
- SMB 2.0.2 is accepted for everybody, and SMB 1 is left out.
- The epic is released in v0.8.0, together with epic 12.

The technical questions are settled in the [overview of the tasks](../../tasks/13-overview.md).

## References

- VISION.md: "Data model", "From data model to smb.conf", "Security".
- [docs/security.md](../security.md): "Another machine on the LAN" and "An SMB user".
- [Epic 04](04-user-and-share-management.md) for access to shares, [epic 09](09-ease-of-use.md) for the design, [epic 11](11-time-machine.md) for Time Machine, and the decisions that this epic changes.
- [docs/time-machine.md](../time-machine.md): the guide.
- Samba: [`smb.conf`](https://www.samba.org/samba/docs/current/man-html/smb.conf.5.html), "server min protocol", and [`vfs_fruit`](https://www.samba.org/samba/docs/current/man-html/vfs_fruit.8.html), "fruit:time machine" and "fruit:time machine max size".

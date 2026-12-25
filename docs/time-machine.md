# Back up a Mac with Time Machine

A Mac can back up to a share on Sambadrome with Time Machine. It is a setting that is turned on and off for a share, and the share can still be used for other files. After you have set it up once, the Mac backs up by itself when it is on the network.

The names of menus and buttons in macOS differ between versions. Look for the nearest one if a name below is not there.

## What you need

- Sambadrome 0.7.0 or later for a share with a size limit. A share without a limit, and turning Time Machine on or off for a share that exists, need version 0.8.0 or later, or `edge`.
- A share folder on a file system with extended attributes. ext4, XFS, Btrfs and ZFS have them, FAT and exFAT do not.
- Enough free space on that disk.

## Choose a size

A Time Machine share can have a size limit in whole GB, counted as macOS shows them (1 GB is 1,000,000,000 bytes), or no limit.

- **A share that is only for backups:** one share for each Mac, with a limit, is what we recommend. About twice the data on the Mac is a good start. The limits of all Time Machine shares on one disk, and everything else that is stored there, should fit on it together. Sambadrome compares each share with the free space on its own, so it does not add the limits up for you.
- **A share that is also used for other files:** set no limit here, because every client, also Windows and Linux, would see a disk of that size. Instead, set a limit on the Mac when macOS offers it ("Disk Usage Limit", when the disk is added). The choice is not there in every version of macOS. Without any limit, backups can fill the disk.

## On the server

Make one user and one share for each Mac.

In the web UI:

1. **Users**, "New user": create the user, for example `alice`, with a password.
2. **Shares**, "New share": type the name, for example `Mac-alice`, check "Time Machine", type the number of GB in "Size limit" (or leave it empty for no limit) and press "Create the share".
3. On the page of the share, under "Access", choose the user and "Read/write" and press "Give access". The Mac needs read/write access to back up.

Or on the command line:

```sh
docker exec -it sambadrome sambadrome user add alice
docker exec sambadrome sambadrome share add Mac-alice --time-machine 500
docker exec sambadrome sambadrome access grant Mac-alice alice rw
```

Use `--time-machine no-limit` instead of a number for a share without a limit.

The folder of the share is `shares/Mac-alice`.

A backup can also be in another storage, such as on another disk (see [Where the files are stored](../README.md#where-the-files-are-stored), from 0.8.0). Choose it under "Storage" in the form, or add `--storage <name>` to the command:

```sh
docker exec sambadrome sambadrome share add Mac-alice --storage media --time-machine 500
```

The folder is then `Mac-alice` in that storage, such as `/mnt/disk2/media/Mac-alice` on the host. Use that path in place of `shares/Mac-alice` below. With several storages, the choice is required.

### A share that exists

To turn Time Machine on for a share, check "Time Machine" on the page for editing it (press "Edit" on the page of the share) and press "Save", or run one of:

```sh
docker exec sambadrome sambadrome share edit Data --time-machine no-limit
docker exec sambadrome sambadrome share edit Data --time-machine 750
```

No file in the folder is changed, and nobody is disconnected: a Mac can use the share for Time Machine when it has reconnected. The share is still an ordinary share that can be used for other files. To add, change or remove the limit, type a new number or empty the field on the same page, or run the command again with a number or `no-limit`.

### Good to know

- Several Macs can use one share. They then share the limit, if there is one, and each user with read/write access can open and delete the others' backup files. With one share for each Mac, this cannot happen.
- Everyone with write access to the share can delete the backups.
- When programs on the server itself use the same files, such as a media server or a sync program, keep Time Machine on a share of its own. Samba does not coordinate locks with them on a share with Time Machine on. This is known from Samba's source, and has not been tried.
- A Time Machine share cannot be read-only, because the Mac must be able to write.
- The folder cannot be used by another share, also not a folder inside or above it.

## On the Mac

1. If network discovery is on for Macs (`DISCOVERY` is `all` or `mdns`) and the share is visible, go to step 2. Otherwise connect to the share first: in Finder, choose "Go", "Connect to Server", type `smb://192.168.1.10/Mac-alice` (with your server's address) and log in as the user.
2. Open System Settings, "General", "Time Machine".
3. Add a backup disk and choose the share.
4. Log in as the user that you gave access, if the Mac asks.
5. Turn on encryption of the backup and choose a password. Keep the password somewhere else than on the Mac. Without it, the backup cannot be restored.
6. In the options of Time Machine, allow backups on battery power if you want them.

The first backup can take many hours. Later backups only copy what has changed.

## What the limit does

- Samba tells every client, not only the Mac, that the disk has the size of the limit. When there is no room left, the Mac deletes its oldest backups.
- It is not a hard limit. Samba does not stop a client that writes more, and files in the folder that are not backups are not counted.
- Without a limit, every client sees the real disk.
- A new limit applies when the client has reconnected. Changing it disconnects nobody.
- A lower limit does not free space at once. The Mac deletes its oldest backups the next time it needs room.

## When Sambadrome warns

These warnings are only for a share with a limit, also when the limit is added later. The page of a Time Machine share, with or without a limit, also says when no enabled user has read/write access.

| Warning | When | What to do |
|---|---|---|
| The limit is larger than the room on the disk. | After a share is created, or a limit is added or changed. The room is the free space and what the share's backups use already. | Choose a lower limit, or free space on the disk. Otherwise the Mac is told that there is more room than there is, and the disk can become full. |
| The folder has other files than backups. | After a share with a limit is created on a folder that was there before, or a limit is added. | Move the other files out of the folder, or remove the limit. They use space that the limit does not count. |
| The limit does not work for a backup, which is named. | On the page of the share in the web UI, for as long as it is so. | Keep an eye on the free space on the server, as this backup can grow until the disk is full. |

Samba only counts backups in folders whose name ends in `.sparsebundle`, and only when it can read the size of their parts in the file `Info.plist`. macOS 10.15 (Catalina) used folders whose name ends in `.backupbundle`, and the limit has no effect on those. To see the name, run this on the server, in the folder where `compose.yaml` is:

```sh
ls shares/Mac-alice
```

For a share in another storage, list its folder there, such as `ls /mnt/disk2/media/Mac-alice`.

If a folder has a permission that keeps you out, use `sudo`.

## Check that a backup can be restored

- Restore one file and one folder now and then, and check that they open.
- Check that the encryption password that you have kept is the right one. The Mac that made the backup may not ask for it, so a restore there does not prove it. A new or erased Mac does ask.
- Do not let this backup be the only copy of important files. The server can be stolen or break at the same time as the Mac, and a backup over the network can be damaged when the connection is lost. Keep another copy somewhere else.

## If the Mac does not find the share

The share can always be added by its address: connect to it in Finder first, as in step 1 above. The Mac does not find it by itself when:

- Network discovery is off, or set to `wsd` (`DISCOVERY`, see [Network discovery](../README.md#network-discovery)).
- The share is hidden.
- The host runs its own Avahi, so Sambadrome's is left out ([When the host already runs Avahi or wsdd](../README.md#when-the-host-already-runs-avahi-or-wsdd)).

With discovery on, check also that the host's firewall lets UDP 5353 in. After many changes to the shares in a short time, it can take a few minutes before the share is announced.

## Turning Time Machine off

1. Turn the disk off on the Mac: under **System Settings** > **General** > **Time Machine**, Control-click the disk and remove it.
2. Uncheck "Time Machine" on the page for editing the share and press "Save", or run:

   ```sh
   docker exec sambadrome sambadrome share edit Mac-alice --time-machine off
   ```

The backups stay in the folder, but the Mac can no longer back up there. All connections to the share are closed at once, and a running backup is interrupted.

## Removing a Mac's backup from the server

First turn the disk off on the Mac: under **System Settings** > **General** > **Time Machine**, Control-click the disk and remove it.

Then open the share in the web UI and choose **Delete**. The page says when there are Time Machine backups in the folder, also when Time Machine has been turned off. Leave **Also delete the folder and all files in it** checked, type the name of the share, and choose **Delete the share and its files**. This removes the share and every backup in it, and it **cannot be undone**. With several Macs on one share, it removes all their backups.

On the command line it is:

```sh
docker exec sambadrome sambadrome share del Mac-alice --delete-files
```

The command line keeps the files unless `--delete-files` is given, unlike the web UI, because it asks no question, and scripts written for it must not start to delete files.

See [The command line](../README.md#the-command-line) for when it refuses.

## Back to an older version

Go through this before you change to the older version.

**From before 0.8:** such a version stops at startup as long as `config.json` has a Time Machine share without a limit (the field `timeMachine`). Give each of them a limit, or turn Time Machine off. The share does not have to be deleted:

```sh
docker exec sambadrome sambadrome share edit Data --time-machine 500   # give it a limit, or
docker exec sambadrome sambadrome share edit Data --time-machine off   # turn Time Machine off
```

Such a version also stops as long as `config.json` has a share with `storage`, which is every share in another storage than `shares`, with Time Machine or not. Delete those shares, or [move them to `shares`](../README.md#moving-a-share-to-another-storage).

**From before 0.7:** such a version also stops as long as `config.json` has a Time Machine share with a limit (`timeMachineGB`). Turn Time Machine off on every share that has it.

If you delete shares instead, `share del` keeps the files. In the web UI, uncheck **Also delete the folder and all files in it** to keep them. To delete them too, see [Removing a Mac's backup from the server](#removing-a-macs-backup-from-the-server).

# Back up a Mac with Time Machine

A Mac can back up to a share on Sambadrome with Time Machine. After you have set it up once, the Mac backs up by itself when it is on the network.

The names of menus and buttons in macOS differ between versions. Look for the nearest one if a name below is not there.

## What you need

- Sambadrome 0.7.0 or later.
- A share folder on a file system with extended attributes. ext4, XFS, Btrfs and ZFS have them, FAT and exFAT do not.
- Enough free space on that disk.

## Choose a size

A Time Machine share has a size limit in whole GB, counted as macOS shows them (1 GB is 1,000,000,000 bytes).

About twice the data on the Mac is a good start. The limits of all Time Machine shares on one disk, and everything else that is stored there, should fit on it together. Sambadrome compares each share with the free space on its own, so it does not add the limits up for you.

## On the server

Make one user and one share for each Mac.

In the web UI:

1. **Users**, "New user": create the user, for example `alice`, with a password.
2. **Shares**, "New share": type the name, for example `Mac-alice`, check "Time Machine", type the number of GB in "Size limit" and press "Create the share".
3. On the page of the share, under "Access", choose the user and "Read/write" and press "Give access". The Mac needs read/write access to back up.

Or on the command line:

```sh
docker exec -it sambadrome sambadrome user add alice
docker exec sambadrome sambadrome share add Mac-alice --time-machine 500
docker exec sambadrome sambadrome access grant Mac-alice alice rw
```

The folder of the share is `shares/Mac-alice`. Use it for this backup only.

A backup can also be in another storage, such as on another disk (see [Where the files are stored](../README.md#where-the-files-are-stored), from 0.8.0). Choose it under "Storage" in the form, or add `--storage <name>` to the command:

```sh
docker exec sambadrome sambadrome share add Mac-alice --storage media --time-machine 500
```

The folder is then `Mac-alice` in that storage, such as `/mnt/disk2/media/Mac-alice` on the host. Use that path in place of `shares/Mac-alice` below. With several storages, the choice is required.

- Several Macs can use one share. They then share the limit, and each user with read/write access can open and delete the others' backup files. With one share for each Mac, this cannot happen.
- Time Machine is chosen when the share is created. An existing share cannot become a Time Machine share, and a Time Machine share cannot stop being one.
- The folder cannot be used by another share, also not a folder inside or above it.
- A Time Machine share cannot be read-only.

To change the limit, type a new one on the page for editing the share and press "Save", or run:

```sh
docker exec sambadrome sambadrome share edit Mac-alice --time-machine 750
```

## On the Mac

1. If network discovery is on for Macs (`DISCOVERY` is `all` or `mdns`) and the share is visible, go to step 2. Otherwise connect to the share first: in Finder, choose "Go", "Connect to Server", type `smb://192.168.1.10/Mac-alice` (with your server's address) and log in as the user.
2. Open System Settings, "General", "Time Machine".
3. Add a backup disk and choose the share.
4. Log in as the user that you gave access, if the Mac asks.
5. Turn on encryption of the backup and choose a password. Keep the password somewhere else than on the Mac. Without it, the backup cannot be restored.
6. In the options of Time Machine, allow backups on battery power if you want them.

The first backup can take many hours. Later backups only copy what has changed.

## What the limit does

- Samba tells the Mac that the disk has the size of the limit. When there is no room left, the Mac deletes its oldest backups.
- It is not a hard limit. Samba does not stop a client that writes more, and files in the folder that are not backups are not counted.
- A new limit applies when the Mac has reconnected. Changing it disconnects nobody.
- A lower limit does not free space at once. The Mac deletes its oldest backups the next time it needs room.

## When Sambadrome warns

| Warning | When | What to do |
|---|---|---|
| The limit is larger than the room on the disk. | After a share is created or its limit is changed. The room is the free space and what the share's backups use already. | Choose a lower limit, or free space on the disk. Otherwise the Mac is told that there is more room than there is, and the disk can become full. |
| The folder has other files than backups. | After a share is created on a folder that was there before. | Move the other files out of the folder. They use space that the limit does not count. |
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

With discovery on, check also that the host's firewall lets UDP 5353 in.

## Removing a Mac's backup from the server

First turn the disk off on the Mac: under **System Settings** > **General** > **Time Machine**, Control-click the disk and remove it.

Then open the share in the web UI, choose **Delete**, leave **Also delete the folder and all files in it** checked, type the name of the share, and choose **Delete the share and its files**. This removes the share and every backup in it, and it **cannot be undone**. With several Macs on one share, it removes all their backups.

On the command line it is:

```sh
docker exec sambadrome sambadrome share del Mac-alice --delete-files
```

The command line keeps the files unless `--delete-files` is given, unlike the web UI, because it asks no question, and scripts written for it must not start to delete files.

See [The command line](../README.md#the-command-line) for when it refuses.

## Back to an older version

A version of Sambadrome from before 0.7 stops at startup as long as `config.json` has a Time Machine share. Delete those shares before you go back:

```sh
docker exec sambadrome sambadrome share del Mac-alice
```

The files of the backups stay in the folder.

A version from before 0.8 also stops as long as `config.json` has a share with `storage`, which is every share in another storage than `shares`, with Time Machine or not. Delete those shares too, or [move them to `shares`](../README.md#moving-a-share-to-another-storage).

If you delete the shares in the web UI, uncheck **Also delete the folder and all files in it** to keep them. To delete them too, see [Removing a Mac's backup from the server](#removing-a-macs-backup-from-the-server).

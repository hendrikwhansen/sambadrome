# Sambadrome – vision

> A Docker image that runs Samba together with a small web UI for creating and managing SMB shares and users in the browser.

## Purpose

Make it easy to run an SMB file server on a home server. Shares and users are created, changed and removed in a web UI instead of by editing `smb.conf`, running `smbpasswd` in a terminal, or editing `compose.yaml` and restarting the container.

The project does not implement SMB. It **configures Samba** as packaged by the Linux distribution, and ships it all as one image.

Sambadrome is open source under the MIT license, and the image is published to a public container registry so anyone can use it.

The name comes from the Sambadrome in Rio de Janeiro, the arena built for the samba schools' parades. Samba is the show, and this project is the arena around it. In text the name is written Sambadrome. The image, the container, the command and paths use `sambadrome`.

## Background

Existing Samba images such as `dockurr/samba` handle one share and one user, set through environment variables. Every change means editing `compose.yaml` or `.env` and restarting the container, which disconnects clients. That is fine for a single share, but does not scale to several shares and users with different permissions.

## Goals

- Create, change and delete **shares** in a web UI.
- Keep the files on **one or more disks**: the storages are set in `compose.yaml`, and one is chosen for each new share.
- Create **users**, change their password, disable them and delete them.
- Control **access per share**: which users can read, and which can read and write.
- Changes take effect **without restarting** the container, and only those that a change concerns are disconnected.
- The container can be **deleted and recreated** without losing shares, users or passwords.
- Files on the host are owned by **one known user** (UID/GID), whichever SMB user writes them.
- A small, readable codebase with no build step.
- A **public, multi-architecture image** that anyone can pull and run.

## Non-goals (v1)

- Active Directory, domain controller, LDAP or Kerberos.
- A file browser, upload or download in the web UI.
- Hard quotas, snapshots and backup of the server's data. The size limit of a Time Machine share is optional, and is only what Samba tells every client.
- Managing more than one server.
- Separate host UIDs per SMB user.
- Access from the internet. Both SMB and the web UI are for the LAN only.
- File protocols other than SMB. See [Protocols and network discovery](#protocols-and-network-discovery) for which may come later and which are out of scope.

## Users

- **Administrator:** one person, the owner of the server. Uses the web UI.
- **SMB users:** family members and devices (Windows, Mac and Linux machines, scanners, media players). They only see shares, never the web UI.

## Principles

1. **Samba does the work.** We generate configuration and call Samba's own tools (`smbpasswd`, `pdbedit`, `smbcontrol`, `testparm`, `smbstatus`).
2. **One source of truth.** `config.json` describes the desired state. `smb.conf` is always generated from it and never edited by hand.
3. **Least privilege.** The web process runs without root. Changes that need root go through one small helper script with a narrow interface.
4. **Validate everything twice.** Input is validated in the web layer and again in the helper script, and `testparm` must accept every new `smb.conf` before it is used.
5. **Few dependencies, no build step.** No frontend build, no database and no bundler.
6. **Recreatable.** All state lives on volumes. Everything else is rebuilt when the container starts.
7. **Infrastructure is set in `compose.yaml`.** Which disks and folders can hold files is infrastructure, so the storages are set there and never in the web UI or with the command line.

## Features in v1

| Area | Feature |
|---|---|
| Shares | Create, edit (comment, visible/hidden, read-only and Time Machine), delete. Time Machine can be turned on and off for a share, with or without a size limit, when it is created and later. Deleting can delete the share's folder and files with it, which cannot be undone. In the web UI this is on by default: a checkbox on the page that confirms the deletion, which the administrator unchecks to keep the data. On the command line `share del` keeps the data unless `--delete-files` is given: it asks no question, and existing scripts must not start to delete files. |
| Access | Per share: a list of users with `read` or `read/write`. |
| Storage | The files can be on several disks or paths, the storages, set in `compose.yaml`. Each new share is in one of them, chosen when there are several. The web UI and the command line show them with their free space. |
| Users | Create, change password, disable/enable, delete. |
| Status | Is `smbd` running, the Samba version, active connections and open files (via `smbstatus --json`). Refreshed on the dashboard and shown by `sambadrome status`. The dashboard also says whether network discovery is on, and the server's name. It shows the free space of the storage, or with several storages a list of them with the folder, free space, number of shares and state of each, and says at the top when a storage is gone, when a disk is probably not mounted on the host or when nothing is mounted at all. |
| Administration | First-run wizard for the admin password, login and logout, change admin password, audit log of changes and logins. |

## Protocols and network discovery

Sambadrome is an SMB server first. Other protocols are only added when they serve the same users and shares without making the image complex or privileged.

| Protocol | Status | Reason |
|---|---|---|
| SMB 2/3 | v1 | The core of the project. Works natively on Windows, macOS and Linux. |
| WS-Discovery (`wsdd`) | v0.4, opt-in | NetBIOS is disabled, so Windows does not show the server under "Network" without it. |
| mDNS/Bonjour (Avahi) | v0.4, opt-in | Lets macOS and Linux find the server. It also announces Time Machine shares by name, so that a Mac finds its backup disk. |
| SFTP | Maybe later | Secure and handy for Linux, macOS and scripts. Needs an extra port and its own password store, because Samba and SSH cannot share passwords. |
| WebDAV | Maybe later | Works over HTTP and suits phones and apps without SMB. Most useful together with remote access, which is a non-goal in v1. |
| NFS | Not planned | Needs the kernel NFS server and a privileged container, or the less common NFS-Ganesha. Breaks the least-privilege principle. |
| AFP | Not planned | Deprecated by Apple. Macs use SMB, and Time Machine needs Samba's `vfs_fruit` ([epic 11](docs/epics/11-time-machine.md)). |
| FTP | Not planned | Insecure and outdated. |
| S3, DLNA/UPnP | Not planned | Different kinds of products (object storage, media streaming). |

### Network discovery and Docker networking

Discovery uses multicast, which does not pass through Docker's default bridge network. It therefore needs `network_mode: host`, which only works on a Linux host, and is off by default. Docker Desktop's host network is its virtual machine, where the computer's LAN address does not exist.

Three environment variables control it:

- `LAN_IP`: the server's own IPv4 address on the LAN, the same name and value as in `.env`. When it is set, `smbd` and the web UI listen only there, also with discovery off. `WEBUI_ADDRESS` still wins for the web UI.
- `DISCOVERY`: `off` (default), `all`, `wsd` or `mdns`. The protocols can be chosen one by one, because many Linux hosts already run Avahi and two of them disturb each other. It needs `LAN_IP`.
- `SERVER_NAME`: the name that is announced, 1–63 letters, digits and `-`, not starting or ending with `-`. Left out, the first part of the host name is used.

The container stops at once, with an error in its log, when a value is invalid, when discovery is on without `LAN_IP`, or when `LAN_IP` is not on any interface in the container. The error mentions `network_mode: host`. If the address is not ready yet after a reboot, Docker's `restart: unless-stopped` tries again. Only SMB, the name, the LAN address and, with mDNS, the names of the visible Time Machine shares are announced, never other shares or users.

| Mode | Discovery | How ports are kept on the LAN |
|---|---|---|
| Bridge (default) | Off | Docker publishes the ports on the LAN address only (`${LAN_IP}:445:445`). |
| Host network (opt-in) | On | Docker cannot restrict host-network ports, so Sambadrome does it itself: `smbd` gets `interfaces = <LAN address>` and `bind interfaces only = yes`, and the web UI listens only on the LAN address. `wsdd` listens on the LAN address and its multicast group. Avahi announces and answers only on the LAN interface, but its socket is on every address. |

Enabling discovery is a deliberate choice that the documentation explains, including what it means for which interfaces the services listen on.

## Architecture

```mermaid
flowchart LR
    Browser -->|HTTPS via reverse proxy| Web

    subgraph Container
        S6[s6-overlay] --> Web
        S6 --> SMBD[smbd]
        Web["webui (Node.js, unprivileged)"] -->|read/write| CFG[(config.json)]
        Web -->|Unix socket, fixed arguments| CTL["smbctl (shell, root)"]
        CTL -->|adduser, smbpasswd, testparm,<br/>smbcontrol reload-config| SMBD
        CTL --> CONF[/etc/samba/smb.conf/]
        SMBD --> CONF
        SMBD --> PDB[(passdb.tdb)]
    end

    Client[Windows/Mac/Linux] -->|SMB 445| SMBD
    SMBD --> SHARES[("storages: /shares and /storage/*")]
```

### Components

- **s6-overlay** starts and supervises `smbd` and `webui`, and runs an init step before the two services start. It also supervises the service `smbctl`, which the init step needs. When discovery is on, it also starts `wsdd` and `avahi-daemon`. With discovery off they are left out completely, with no supervisor process either: the stage 2 hook (`stage2-hook`) only adds the services that `DISCOVERY` asks for.
- **webui** (Node.js) handles HTTP, login, validation and templates. It writes `config.json`, generates a candidate `smb.conf` and calls `smbctl`. It runs as the user `webui`. A network disk may never answer, so a storage gets only one question at a time, about its free space or a share's folder, and keeps at most one of Node's threads, and there are 8 of them (`UV_THREADPOOL_SIZE`), also for the command line.
- **smbctl** is a small shell script with a few subcommands. It is the only program that runs as root for `webui`: the s6 service `smbctl` starts it for each call over the socket `/run/sambadrome-smbctl/socket`, and only for the user ID of `webui`. Its subcommands are:
  - `user-add <name>` – creates a Linux user without login and a Samba user. The password is read from stdin.
  - `user-passwd <name>` – password from stdin. Also works for a user whose Samba password is missing.
  - `user-enable|user-disable <name>`
  - `user-disconnect <name>` – closes the user's open connections. Other users stay connected.
  - `user-del <name>` – deletes the Samba password, closes the user's connections and deletes the Linux user.
  - `share-mkdir <storage> <path>` – creates the folder of a new share in a storage, owned by `shareowner`, or reports the owner and mode of one that exists. It never changes an existing folder. The storage is given by its name (`shares` for `/shares`, otherwise a folder mounted directly below `/storage`), and it must be one that `init-samba` has found, so the web process cannot add one. A folder that is not on a mount is refused, as its files would be lost with the container.
  - `share-disconnect <name>` – closes all open connections to a share.
  - `share-setaside <storage> <path>` – the first, quick step of deleting a share's files: renames the folder, in the same parent folder, to a name that starts with `.sambadrome-deleting-`, and prints the new path. A new share can then use the old name at once.
  - `share-purge <storage> <path>` – the second step: deletes a folder that was set aside, and no other. The content is deleted as `shareowner`, and root only removes the empty folder. Links are removed, never followed. Both steps refuse a folder that a share in the installed `smb.conf` uses (or one inside or above it), that is or holds a mount point, that has several spaces in a row or that is reached through a link.
  - `apply` – reads the candidate `smb.conf` from stdin, refuses every line that Sambadrome does not write itself and every folder that is not really inside a storage, demands the LAN address that `init-samba` has checked, if there is one, validates it with `testparm -s`, installs it and runs `smbcontrol smbd reload-config`. If a step fails, the old file stays in place. It then writes Avahi's file for the visible Time Machine shares, or removes it when there are none. A failure there is only a warning: the new `smb.conf` stays in force.
  - `sync-users` – at startup: reads `<name> enabled|disabled` lines from stdin, removes the Linux users that are no longer in `config.json`, recreates the others, and enables or disables the Samba accounts. If only the case of a name has changed, the user may need a new password, and a warning says so.
  - `status` – first checks that `smbd` runs and answers `smbcontrol smbd ping`, and otherwise exits with code 4 and `smbd is not running`. Then it returns `smbstatus --json`.

  `smbctl` only touches Linux accounts in the group `smbusers`, which it has created itself.
- **smbd** is Samba's file server. There is no `nmbd` and no NetBIOS.
- **healthcheck** is the image's `HEALTHCHECK`, a shell script. It asks `smbd` with `smbcontrol smbd ping`, and asks the web UI for a static file on the address and port it listens on (`WEBUI_ADDRESS`, else `LAN_IP`, else every address, and `WEBUI_PORT`). When the web UI listens on every address, the check asks `127.0.0.1` (`::1` with `WEBUI_ADDRESS=::`). A static file needs no login and is not written to the log, so the check leaves nothing in the log or the audit log and is not a login attempt. It says which of the two does not answer. It runs every 30 seconds, and the container is `unhealthy` after three failures in a row. Docker only shows the result and does not restart an unhealthy container. It does not check that a login works, or the discovery services.

### What a change means for connected clients

| Change | Connected clients |
|---|---|
| New share or user, first access to a share, comment, visibility | Nobody is disconnected, and the change applies at once. |
| Access removed or reduced to read, user disabled or deleted, new password | That user's connections are closed at once. |
| Share deleted or made read-only | All connections to that share are closed at once. |
| Access raised to read/write, or a share no longer read-only | Nobody is disconnected. Connected clients get the new access when they reconnect. |
| Time Machine turned on | Nobody is disconnected. Connected clients can use the share for Time Machine when they have reconnected. |
| Time Machine turned off | All connections to that share are closed at once, so that a Mac does not go on with the old setting. A running backup is interrupted. |
| Limit of a Time Machine share added, changed or removed | Nobody is disconnected. Clients see the new size when they have reconnected. |

Samba keeps the old access on an open connection, so Sambadrome closes it. Clients normally reconnect by themselves.

### Example: creating a share

1. The administrator fills in the form. `webui` validates it with zod.
2. `webui` runs `smbctl share-mkdir` with the chosen storage, which creates the folder in it, or reports the owner and mode of one that exists. If `PUID`/`PGID` cannot use it, the UI shows a warning when the share has been created.
3. `webui` writes the new `config.json` atomically (temporary file, then `rename`).
4. `webui` generates the candidate `smb.conf` from `config.json`.
5. `webui` sends it to `smbctl apply` on stdin. The script checks it, runs `testparm`, installs the file and reloads the configuration.
6. If step 5 fails, `config.json` is rolled back (with a new revision) and the error is shown in the UI. A folder created in step 2 stays.
7. The action is written to the audit log.

### Pages for users and shares

- The pages follow the approved design in `docs/design/mockups.html`: a bar at the top, a menu on the left (a row of four on a phone, without a menu button), light and dark mode from the browser, and tables that become lists on a phone.
- `/users` and `/shares` are lists with a button to create a new one. Each user and each share has a page of its own with its details and actions.
- Deleting has a confirmation page, which says which shares a user loses access to, or which folder a share uses. For a share it also shows how much the folder holds (counted for about a second, links not followed), says when there are Time Machine backups in the folder, whether Time Machine is on or off, and has a checkbox, checked from the start, to delete the folder and its files too. The name of the share must then be typed; unchecking the box keeps the files without it. After an error the box is as it was sent. When the files cannot be deleted, the page says why in place of the checkbox. Everything works without JavaScript.
- A share whose storage is gone, or whose disk is probably not mounted on the host, is tagged "Not available" in the list, and its page says why at the top. Its access list and settings are changed as usual, and take effect when the storage is back. It can be deleted, but not its files.
- On the dashboard, one storage that works is a line with its free space under "Server", and several, or one that does not work, have a panel "Storage". A disk that does not answer delays the page by about a second the first time, and its free space is shown as not known.
- With several storages, the form for a new share has a required choice, "Storage", with the name, folder and free space of each, and nothing is chosen beforehand, so that files do not end up on the wrong disk or outside the backup by accident. A storage whose disk is probably not mounted on the host cannot be chosen, and the form says why. With one storage there is no choice, and the "Folder" field shows its path in front. When no storage can take a share, because there is none or the disks of all of them are probably not mounted, the page says why in place of the form.
- Time Machine is a checkbox with an optional size limit, on the form for a new share and on the page for editing one. The field for the limit shows when the box is checked, without JavaScript. Left empty, there is no limit, and the field says what that means with and without one. The page for editing a share with Time Machine on says, before anything is saved, that turning it off closes all connections and interrupts a running backup, and how to remove the disk on the Mac. A refusal is shown at the checkbox or the field. The page of a Time Machine share says when no enabled user has read/write access, which a Mac needs to back up.
- Access is changed on the page of the share, one user at a time, with a pair of buttons, Read and Read/write, and each click takes effect at once. htmx replaces only that part of the page.
- An error that belongs to a field is shown next to it. Known errors from `smbctl`, `s6-sudo`, `testparm` and `smbpasswd` are shown at the top of the page as a plain message that says what to do, with Samba's original text under "Details". Unknown errors are shown as they are. What was typed is kept, except passwords.

### At startup

The service `smbctl` starts before `init-samba`, which needs it for steps 4 and 5.

1. `init-samba` creates `shareowner` with `PUID`/`PGID` (default 1000) and the folders Samba needs, and sets the owner of `/data/config`.
2. The settings are checked. With `LAN_IP`, the address must exist in the container. `init-samba` writes the checked address, the server name and Avahi's configuration to `/run/sambadrome-network`, where only root can change them.
3. The storages, the places where files may be stored, are found from the container's mounts: `/shares`, also when only something below it is mounted, and each folder mounted directly below `/storage`, whose name is the folder's. `init-samba` writes their names to `/run/sambadrome-storage/names`, where only root can change them. A name that cannot be used, or two storages that share files on the host, stops the container. With nothing mounted, the container starts without storage, and the log says why.
4. As `webui`, `smbctl sync-users` recreates the Linux users from `config.json`. Samba passwords are already in `passdb.tdb` on a volume.
5. As `webui`, `smb.conf` is generated from `config.json` and installed with `smbctl apply`. The log then warns about each storage that is gone, about each storage whose disk is probably not mounted on the host, and about any other share folder that does not exist.
6. `smbd` and `webui` start, and `wsdd` and `avahi-daemon` when `DISCOVERY` asks for them.

If `config.json` cannot be used, a step fails or a setting such as `WEBUI_PORT` or `LAN_IP` is invalid, the container stops with an error in its log.

When a disk is not mounted on the host as the container starts, Docker mounts an empty folder on the system disk in its place, and nothing tells the two apart but what is missing. So a storage that has shares, none of whose folders exist, is taken to have its disk not mounted, `/shares` too: the log and `status` say so, and new shares are refused there, so that new files do not fill the system disk and disappear from view when the disk is mounted again. A disk that gives an error or no answer is not reported, and it cannot be found out for a storage without shares. A disk that is mounted on the host later is only seen after a restart of the container. An administrator who deleted the folders must delete those shares first.

### Command line

`sambadrome` is a command inside the image that manages users, shares and access like the web UI does: `docker exec -it sambadrome sambadrome <command>`.

- `user list|add|passwd|enable|disable|del`
- `share list|add|edit|del`: `share list` shows the storage of each share, with `(not mounted)` when it is gone and `(disk not mounted?)` when its disk is probably not mounted on the host; `share del` keeps the files, unless `--delete-files` is given (unlike the web UI, where deleting them is on by default: the command asks no question, and existing scripts must not start to delete files); `share add` takes `--path`, `--storage <name>` (required when there are several storages, so that files do not end up on the wrong disk; with one it is used), `--comment`, `--hidden`, `--read-only` and `--time-machine`; `share edit` changes only the comment, visible/hidden, read-only/writable and, with `--time-machine`, Time Machine. `--time-machine <GB>` is on with that limit, `--time-machine no-limit` is on without one, and `--time-machine off` is off. The share after the change is what counts, so Time Machine can be turned off and the share made read-only in one command. The help of `share edit` says that `off` interrupts a running backup.
- `access grant|revoke`
- `storage list`: the name, folder, free space, number of shares and state (`available`, `not mounted` or `disk not mounted?`) of each storage, also of one that is gone but that shares are in.
- `status`: shows whether `smbd` runs, the Samba version, the connections and the open files. Exit code 1 when `smbd` does not run. It also warns when a storage is gone, its disk is probably not mounted or none is mounted, without changing the exit code.
- `reset-admin`: deletes the web UI's admin password (see "Forgotten admin password"). `reset-admin` and `status` are the only commands of one word, and `docker exec sambadrome reset-admin` works as well.

It runs as `webui` (the wrapper drops root with `s6-setuidgid`) on the same service layer as the web UI. Passwords are never arguments: with `-it` it asks twice without echo, and with `-i` it reads the first line of stdin. Results go to stdout; errors, warnings and notes go to stderr. Exit code 0 is success (also with warnings), 1 a failed command and 2 wrong usage. When a disk has still not answered 15 seconds after the command is done, the process kills itself, and the exit code is 137. Deleting does not ask for confirmation, so the commands work in scripts, also with `--delete-files`, which is explicit.

### Deleting a share's files

The command line and the web UI use the same function of the service layer. Only the folder in the share's own storage is deleted. It first refuses what it can know: a storage that is gone, a storage whose disk is probably not mounted (see "At startup"), where the files are although the folder seems not to exist, a folder that another share uses (or one inside or above it), a mount point, a link and several spaces in a row. It then removes the share from `config.json`, applies, disconnects the clients and sets the folder aside, all under the lock. The slow deletion runs after the lock is released, so other changes do not wait for it. Before it starts, the audit log gets its first line, because interrupting the command does not stop the deletion but would keep the outcome from being written. The files are kept, with a warning, when a client could not be disconnected or the folder could not be set aside. When the deletion fails or is only partly done, the warning gives the path of what is left. A container that is stopped during a deletion can leave a folder named `.sambadrome-deleting-…`, which can be deleted by hand.

## Data model

`/data/config/config.json`:

```json
{
  "version": 1,
  "revision": 12,
  "shares": [
    {
      "name": "Data",
      "path": "data",
      "comment": "Shared files",
      "browseable": true,
      "readOnly": false,
      "access": [
        { "user": "alice", "level": "rw" },
        { "user": "tv", "level": "r" }
      ]
    }
  ],
  "users": [
    { "name": "alice", "enabled": true, "createdAt": "2026-12-18T10:00:00Z" },
    { "name": "tv", "enabled": true, "createdAt": "2026-12-18T10:05:00Z" }
  ]
}
```

- `revision` goes up by at least one every time the web UI or the CLI changes the file. Every form in the web UI sends the revision it was loaded from, and the change is refused if the file has another one, so that nobody overwrites a change made in another tab or with the CLI. A change that is rolled back also gets a new revision. A file without `revision` counts as revision 0.
- `path` is relative to the share's storage (see below) and may have several levels. Absolute paths, `.` and `..`, control characters and `% " \ : * ? < > |` are rejected. Two shares may use the same folder, unless one of them is a Time Machine share. Folders are only compared within a storage: the same `path` in two storages is two folders.
- `storage` is optional: the storage that the share's folder is in. A storage is a folder mounted in the container: `/shares`, with the name `shares`, or a folder directly below `/storage`, whose name is the name of the storage. The field is only written for a storage other than `shares`, so that a file without it still works with an older version. `"storage": "shares"` written by hand means the same as leaving it out, and the name has the same case as the mount. A version of Sambadrome from before 0.8 refuses a file with this field.
- Storages are infrastructure and are therefore set in `compose.yaml`, not in the web UI: the data model only names them. A name follows the rule for share names, is unique without regard to case, and is not `shares` below `/storage`. Two storages that are the same folder on the host, or one inside the other, stop the container. An overlap that the kernel does not show, such as a mergerfs volume and one of its disks, cannot be found.
- A storage that is gone, for example because its line was removed from `compose.yaml`, stops only its shares. The container starts and the other shares work. The affected ones are left out of `smb.conf` and kept in `config.json`, so they come back with the storage. The log names the storage and its shares. Such a share can be deleted, but not its files. With no storage at all, the container and the web UI start too.
- `timeMachineGB` is only in a Time Machine share with a limit: its limit in whole GB (1000³ bytes, as macOS shows them), from 1 to 1,000,000. A Time Machine share, with either this field or `timeMachine`, is never read-only, and its folder is not the folder of another share, or inside or above one. A version of Sambadrome from before 0.7 refuses a file with this field.
- `timeMachine` is only in a Time Machine share without a limit. It is only ever `true`, and is never there together with `timeMachineGB`. A version of Sambadrome from before 0.8 refuses a file with this field.
- Time Machine can be turned on and off for any share, also an existing one, and a limit added, changed and removed. No file in the folder is changed by it, and the share is still an ordinary share that can be used for other files, not only for backups. It cannot be turned on for a share that is read-only, or whose folder is the folder of another share, or inside or above it.
- Sambadrome warns when the limit of a Time Machine share is larger than the free space and the share's backups together, when the folder has other files than backups as Time Machine is turned on with a limit or a limit is added, and, on the page of the share, when Samba does not count a backup. There are no such warnings for a share without a limit.
- Share names and user names are unique without regard to case, because SMB treats them that way.
- Unknown fields, users in `access` that do not exist, and a higher `version` make the file invalid. The container then stops with an error and leaves the file as it is.
- **Passwords are never stored in `config.json`.** They exist only as hashes in Samba's `passdb.tdb`.
- The admin login is stored separately in `/data/config/admin.json`. It has a version, the scrypt hash and a random session ID that is new for every new password, and only `webui` can read it (mode 0600).

### From data model to smb.conf

```ini
[global]
   server role = standalone server
   server min protocol = SMB2_02
   smb ports = 445
   disable netbios = yes
   map to guest = never
   restrict anonymous = 2
   load printers = no
   force user = shareowner
   force group = shareowner
   create mask = 0664
   directory mask = 0775
   vfs objects = fruit streams_xattr
   fruit:metadata = stream
   fruit:nfs_aces = no
   fruit:veto_appledouble = no

[Data]
   path = /shares/data
   comment = Shared files
   browseable = yes
   read only = yes
   valid users = alice tv
   write list = alice
```

- `path` is the storage's folder and the share's `path`, such as `/storage/media/films`. A share whose storage is not mounted is left out.
- With a LAN address, `interfaces = <LAN address>` and `bind interfaces only = yes` come after these lines in `[global]`, so `smbd` only listens there.
- The last four lines of `[global]` are for Macs (`vfs_fruit`), and they are there for every share, also without a Time Machine share: a Mac negotiates them on the first share it opens, for all of them, and they decide how a file's extra information is stored. Clients can store such information with a file (named streams, for example a Mac's tags or where a file was downloaded from), and it is kept in extended attributes. `fruit:veto_appledouble = no` keeps the `._` files that a Mac makes on other servers visible and usable.
- `force user`/`force group` point to an internal user `shareowner` with `PUID`/`PGID` from the environment. That is why all files on the host are owned by the same user.
- Access is controlled with `valid users` (everyone with access) and `write list` (those with `rw`). If a share is `readOnly`, `write list` is left out. A share without any access gets `valid users = shareowner`, which denies everyone: an empty list would let every user in, and `shareowner` has no SMB password.
- A Time Machine share also gets `fruit:time machine = yes`. `fruit:time machine max size = <bytes>` is only there when the share has a limit. Samba then reports that size to every client, and counts only the backups in the folder. Without a limit, every client sees the real disk.

## Tech stack

| Layer | Choice | Reason |
|---|---|---|
| Base image | Alpine Linux, current stable release pinned by minor tag (now `alpine:3.25`) | Small image, and Samba and Node.js are available as packages for all target architectures. |
| SMB server | Samba from Alpine's packages | Maintained by the distribution, so we do not build Samba ourselves. |
| Network discovery (opt-in) | `wsdd` for Windows, Avahi for macOS/Linux | Established daemons, packaged by Alpine for both architectures. Started by s6-overlay only when discovery is enabled. `wsdd` needs Python, which adds about 38 MB to the image. The smaller `wsdd2` is not in Alpine and listens on every address. |
| Process supervision | s6-overlay (Alpine package `s6-overlay`) | Supervises several processes, gives ordered init steps and handles signals correctly. Service scripts use `#!/bin/sh`, because Alpine's package has no `/command/execlineb`. |
| Runtime | Node.js, current LTS (Alpine package `nodejs`) | Well-known platform with built-in `node:crypto` and `node:test`. The local Node major is kept in line with the image through `.nvmrc` and `engines` in `package.json`. |
| Language | TypeScript via Node's built-in type stripping | Types without a build step. Only erasable syntax: no `enum` and no `namespace`. |
| HTTP | Fastify | Fast and well documented, with official plugins for sessions, CSRF and rate limiting. |
| HTML | Server-rendered with Eta templates and htmx for small dynamic parts | No SPA and no frontend build. The UI is in English only, with the texts written in the templates. Only short messages about a form that was just sent, and the error messages that the command line shows too, come from the code. |
| CSS | Our own stylesheet, `public/app.css`, with Lucide icons copied into the templates | The design in `docs/design/mockups.html`, with light and dark mode from the browser (`light-dark()`), no framework to override and no build. |
| Validation | zod | One schema is used for both forms and `config.json`. |
| Login | scrypt from `node:crypto`, `@fastify/secure-session`, `@fastify/csrf-protection`, `@fastify/rate-limit` | `@fastify/secure-session` is the only dependency with native code (libsodium, with finished builds for Alpine on both architectures). Protects against CSRF and brute force. |
| Storage | JSON files with atomic writes, and an append-only audit log (JSON Lines, written under a lock and rotated by size) | One administrator and few objects, so a database is unnecessary. |
| Root operations | A small s6 service (`s6-ipcserver`, `s6-sudod`) that only runs `/usr/local/bin/smbctl`, and only for `webui` | The web process runs without root. The interface is small and easy to review, it needs no extra package, and it works with `no-new-privileges`, unlike `sudo`. |
| Running commands | `execFile` with argument lists, passwords via stdin | No shell, so no injection. Passwords never appear in the process list. |
| Tests | `node:test` for unit tests, integration tests with `docker compose` and `smbclient`, and a check of every page in an installed Chrome or Edge (`npm run check:pages`): width on a phone, contrast and forms without JavaScript | Tests the real Samba, not a mock. |
| Lint/format | Biome | One tool for both, fast and without plugins. |
| CI/CD | GitHub Actions: lint, test, ShellCheck, `npm audit`, a scan of the image with Grype, multi-arch build with Docker Buildx, push to GHCR | Runs on every pull request. The image scan fails on high and critical vulnerabilities that have a fix, before anything is published. A git tag gives the image that was tested for that commit its version tags. |
| Dependencies | A daily workflow of our own for the Alpine and npm packages, and Dependabot, once a month, for GitHub Actions, the development tools and the versions that need a review | Updates are tested and released without anyone doing anything. See [Tags and releases](#tags-and-releases). |

## Open source and distribution

### License

- The project's own code and documentation are licensed under the **MIT license** (see [LICENSE](LICENSE)).
- The image also contains third-party software under its own licenses, most notably Samba (GPL-3.0), Alpine Linux packages, Node.js and s6-overlay. A `THIRD_PARTY_NOTICES.md` lists them. The source code for the Alpine packages is available from Alpine's own repositories.

### Container registry

- The image is published to the **GitHub Container Registry** as a **public** package:

  ```
  ghcr.io/hendrikwhansen/sambadrome
  ```

- Anyone can pull it without logging in.
- New GHCR packages start out private, so the package must be made public once in its settings on GitHub after the first push.
- The image is labelled with `org.opencontainers.image.source` pointing to the GitHub repo, so the package is linked to the repository and shows its README and license.

### Architectures

- `linux/amd64` and `linux/arm64`, so the image runs on ordinary PCs and servers as well as on a Raspberry Pi 4/5 and similar machines.

### Tags and releases

| Tag | Meaning |
|---|---|
| `1.2.3`, `1.2`, `1` | Semantic versions, from git tags `v1.2.3`. |
| `latest` | The newest release. |
| `edge` | The newest commit on `main`. Not for production use. |
| `sha-<commit>` | A specific commit, for debugging. |

- A release is made by pushing a git tag `vX.Y.Z` on a commit on `main`. GitHub Actions gives the image that was already tested and published for that commit (`sha-<commit>`) the tags above, instead of building it again, and creates a GitHub Release with release notes. Without that image nothing is published. A release never overwrites a version that exists. A release that stopped halfway can be run again.
- Images get build provenance and an SBOM as attestations, so users can verify where an image comes from.
- Versions before v1.0 only get the tag `X.Y.Z`, and are for testing on a real server (epic 08). The tags `X.Y`, `X` and `latest`, GitHub Releases, attestations and the daily update come with v1.0 (epic 10).
- The image is built every day with updated dependencies: Alpine packages at once, and npm packages to minor and patch versions that are at least 7 days old. When nothing in the image has changed, nothing is released. Otherwise the image is tested like any other, and released by itself as the next patch version.
- `main` can always be released, because the daily update releases what is on it. Larger work is done on a branch.
- New major versions of npm packages and new versions of Alpine (`3.25` to `3.26`) come as pull requests from Dependabot, and the owner reviews them. Dependabot also collects the updates of the GitHub Actions and of the development tools, in one pull request each a month.
- The newest release is scanned for known vulnerabilities every day, also when no dependency has changed.
- Every build also upgrades the packages that come with the base image, because a fix is in Alpine's repository before it is in the base image.

### Community

- Anyone may use the image, commercially or not, and fork the repository to make their own version.
- The project is maintained for the owner's own needs, with little time for it. Issues and pull requests are welcome, but may not be answered, reviewed or merged. The README says so, and there is no `CONTRIBUTING.md` and no templates.
- Before v1.0 the repo gets a `README.md` with a quick start and a short `SECURITY.md` explaining how to report vulnerabilities privately.
- What changed in a version is in its GitHub Release, whose notes are made by the release workflow. There is no `CHANGELOG.md`.

## Repository layout

```
.
├── Dockerfile
├── .dockerignore                # allowlist for the build context
├── compose.example.yaml
├── compose.discovery.example.yaml   # host networking with network discovery
├── .env.example
├── .gitattributes, .gitignore
├── .grype.yaml                  # exceptions for the image scan in CI
├── .nvmrc, package.json, tsconfig.json, biome.json   # Node version and tooling
├── .github/workflows/           # ci.yml, release.yml for versions, and update.yml, the daily update
├── .github/dependabot.yml       # monthly pull requests for what update.yml leaves to the owner
├── release/                     # packages.ts: which packages changed between two images
├── rootfs/                      # copied into the image
│   ├── etc/samba/smb.conf       # no shares; replaced at startup
│   ├── etc/avahi/services/      # smb.service; smbctl apply adds timemachine.service
│   ├── etc/s6-overlay/s6-rc.d/
│   │   ├── init-samba/          # startup: sync-users + generate smb.conf
│   │   ├── smbctl/              # runs smbctl as root for webui, over a Unix socket
│   │   ├── smbd/
│   │   └── webui/
│   ├── etc/s6-overlay/discovery/   # wsdd and avahi: only added to s6 when DISCOVERY asks for them
│   ├── etc/s6-overlay/user-bundles.d/user/contents.d/   # services started at boot
│   ├── etc/s6-overlay/scripts/  # the init-samba script and stage2-hook
│   ├── etc/sambadrome/smbctl-access/   # the user ID that may call smbctl
│   └── usr/local/bin/
│       ├── smbctl
│       ├── sambadrome           # starts src/cli.ts as webui
│       ├── reset-admin          # short for sambadrome reset-admin
│       └── healthcheck          # Docker's health check: do smbd and the web UI answer?
├── src/
│   ├── server.ts                # starts the web server
│   ├── app.ts                   # builds the web server
│   ├── security-headers.ts      # the headers every response gets
│   ├── settings.ts              # environment variables of the web UI
│   ├── cli.ts                   # the sambadrome command
│   ├── cli/                     # argument parsing, password input and text output
│   ├── startup.ts               # run by init-samba
│   ├── startup-network.ts       # checks LAN_IP, DISCOVERY and SERVER_NAME at startup
│   ├── startup-storage.ts       # run by init-samba: finds the storages in the mounts
│   ├── storage.ts               # which mounts are storages, and whether two share files
│   ├── network.ts               # LAN address, server name and discovery settings
│   ├── errors.ts                # errors shown to the administrator
│   ├── time.ts                  # times shown in the container's time zone
│   ├── audit/                   # the audit log file and its entries
│   ├── config/                  # zod schemas, read/write and lock config.json
│   ├── samba/                   # service layer: users, shares and storages, smb.conf, calls to smbctl
│   ├── views.ts                 # renders the Eta templates
│   ├── auth/                    # admin.json, password hashes, sessions, setup mode and login attempts
│   ├── routes/                  # setup, login, dashboard and status, users, shares, audit log, account and static files
│   └── views/                   # Eta templates
├── public/                      # app.css, logo.svg and htmx-<version>.min.js
├── test/
│   ├── unit/
│   ├── integration/
│   ├── pages/                   # npm run check:pages: every page in a browser
│   ├── difficult-values.ts      # the values that the input tests send everywhere
│   ├── form-fields.ts           # every field of every form, for those tests
│   ├── smoke-test.sh            # checks a built image
│   └── shellcheck.sh            # ShellCheck on every shell script
├── docs/
│   ├── design/                  # the approved design of the web UI
│   ├── epics/                   # one file per epic
│   ├── security.md              # threat model, what runs as root, and the accepted risks
│   └── time-machine.md          # guide: back up a Mac with Time Machine
├── tasks/                       # task files planned from the epics
├── CLAUDE.md                    # rules for working on the code
├── LICENSE
├── README.md
├── THIRD_PARTY_NOTICES.md
└── VISION.md
```

## Authentication

Every page and action in the web UI requires login, except the login page itself and the first-run wizard. SMB users cannot log in to the web UI. There is one administrator in v1, with the fixed username `admin`.

### First-run wizard

There is no default password and no admin password in environment variables or Docker secrets. The admin password is set in a wizard the first time the web UI is opened:

1. When the container starts and `admin.json` does not exist, Sambadrome is in **setup mode**. Every page redirects to `/setup`.
2. The container generates a random **setup token** and writes it to its log together with the setup URL. The administrator reads it with `docker logs sambadrome`. The environment variable `WEBUI_URL` (optional, such as `http://192.168.1.10:8445`) is only used for this: the log then shows a clickable link, and otherwise a general text.
3. The wizard asks for the setup token and the new admin password (twice, at least 12 characters).
4. When the wizard completes, the password is saved as a scrypt hash in `admin.json`, the token stops working and the administrator is logged in.

The setup token makes sure that only someone with access to the server's Docker log can claim a new installation. Without it, anyone on the network who opened the URL first could set the admin password. A new token is generated on each restart until setup is completed, and also after `reset-admin`, which the web process notices within about a second. An `admin.json` that exists but cannot be read never starts the setup again: the web UI is closed with a message and the problem is logged, while Samba keeps running. Attempts are rate limited like the login.

### Sessions

- Login creates a session cookie (`HttpOnly`, `SameSite=Strict`, `Secure` behind TLS).
- A session expires after 1 hour of inactivity and after at most 12 hours in total. Both limits can be changed with the environment variables `SESSION_IDLE_MINUTES` (default 60) and `SESSION_MAX_MINUTES` (default 720), from 1 minute to 30 days.
- The UI has a "Log out" button. Changing the admin password requires the current password, is limited like the login (a wrong current password counts, but only the limit per address blocks the form, so an attack cannot stop the administrator from changing the password), and logs out all other sessions, because the cookie holds the session ID from `admin.json`. The browser that made the change stays logged in.
- Every POST requires a CSRF token.
- Wrong passwords and setup tokens are counted for the login, the first-run wizard and changing the admin password together. 10 wrong attempts in 15 minutes from one address block that address. 100 wrong attempts in total block new logins for everyone until the 15 minutes are over. The 15 minutes start with the first attempt and are not extended during the block. During a block, the right password is refused too, with status 429 and the minutes left. An address that is already blocked does not add to the total, so one machine cannot lock out everyone alone. Sessions that exist keep working, and restarting the container clears the block. IPv6 addresses are counted by their /64 network.

### Forgotten admin password

The password can only be reset by someone with access to the server:

```
docker exec sambadrome reset-admin
```

The command deletes `admin.json`, logs out all sessions and puts Sambadrome back into setup mode with a new setup token in the log. `docker exec sambadrome sambadrome reset-admin` does the same. It also helps when `admin.json` is damaged. Shares, users and SMB passwords are not touched, and connected SMB clients are not affected.

### TLS

Sambadrome serves plain HTTP. The LAN port in `compose.example.yaml` is the default, so passwords are sent unencrypted on the LAN. The [README](README.md#reverse-proxy-with-tls) shows how to put the web UI behind a reverse proxy with TLS instead, which is recommended. Whether the image should be able to serve TLS itself is an open question.

`TRUSTED_PROXY` is an optional environment variable with the reverse proxy's address or network, such as `172.20.0.0/16` (one IPv4 or IPv6 address or network, no host names or lists). Only requests from there are believed when they say who the visitor is (`X-Forwarded-For`) and whether the browser uses HTTPS (`X-Forwarded-Proto`). The session cookie is then marked `Secure` behind HTTPS. Without `TRUSTED_PROXY`, nothing is trusted and those headers are ignored. Behind a proxy that is not trusted, all visitors share the proxy's address, so one of them can block the login for all.

## Security

The threat model, what runs as root and the risks that remain are in [docs/security.md](docs/security.md).

- **Network:** Bind port 445 and the web UI to the host's LAN address only. With published ports, Docker bypasses host firewalls such as ufw, so the bind address is what keeps the ports off other interfaces. With host networking, Sambadrome does the binding itself (`LAN_IP`). Putting the web UI behind a reverse proxy with TLS (for example Caddy or Traefik) is recommended.
- **Web UI access:** login, the first-run wizard with a setup token, sessions and password reset are described under [Authentication](#authentication).
- **Input:** User, share and storage names must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`. For users and shares, reserved names (such as `global`, `homes`, `printers` and `ipc$`, and for users the container's own accounts, such as `root`) are rejected. No name is reserved for a storage, but below `/storage`, `shares` is refused, as it is the name of the storage at `/shares`. Comments may not contain line breaks, `%`, `"` or `\`, which Samba would interpret. Share paths are restricted in the same way. This makes it impossible to inject lines into `smb.conf`.
- **Storages:** `init-samba` finds them from the container's mounts and writes their names to a file that only root can change. `smbctl` takes the name of a storage, never its path, and works only inside the storages in that file, so the web process cannot add one (see [docs/security.md](docs/security.md#storages-that-share-files)).
- **Commands:** Always `execFile` with an argument list, never a shell. Passwords are sent via stdin. `smbctl` validates its arguments again.
- **Privileges:** the compose examples drop all of root's capabilities except the few that are needed (see [Deployment](#deployment)) and set `no-new-privileges`, and the web process has no capabilities at all.
- **SMB:** at least SMB 2.0.2, which older scanners need, and never SMB 1; no guest access, no NetBIOS and no printers. An anonymous session gets no shares, user names or account details (`restrict anonymous = 2`), though it can find out whether a share with a guessed name exists. Samba does not limit password guessing (see [docs/security.md](docs/security.md#another-machine-on-the-lan)).
- **Host networking:** Docker no longer limits which interfaces the ports are on. With `LAN_IP`, Sambadrome binds `smbd` and the web UI to that address itself, and the host's firewall applies to the ports, unlike with published ports. `smbctl apply` demands the address that `init-samba` has checked, so the web UI cannot change the binding. `wsdd` runs as the user `wsdd`, and Avahi drops root by itself. Avahi's socket is on every address, but it only answers on the LAN interface (see [Network discovery and Docker networking](#network-discovery-and-docker-networking)).
- **Audit log:** who did what and when, but never passwords.
  - **Format:** JSON Lines in `/data/config/audit.log` (mode `0640`, owner and mode put back by `init-samba` at every start). Fields: `time` (UTC, ISO 8601), `actor` (`admin` or `cli`), `source` (`web` or `cli`), `address` (web only), `action`, `target`, `level`, `files` (for `share.del`: `deleted`, `kept` or `partly`; a deletion of files also writes a line with `deleting` before the slow step, so that an interrupted one is in the log; older lines have none), `result`, `error` and `original` (Samba's own error text).
  - **Logged:** every change to users, shares and access that reached Samba, also one that was rolled back, and login, failed login, logout, setup, a wrong setup token, a changed or refused admin password and `reset-admin`. Not logged: changes refused before Samba, and attempts refused by the rate limit or before the password or token was compared.
  - **Rotation:** at `AUDIT_LOG_MAX_MB` (default 10) the file becomes `audit.log.1`, and one old file is kept. The web UI and the CLI write under a lock in `/run/sambadrome` (`audit.lock`), so lines are never mixed or cut.
  - **Never written:** passwords, password hashes, setup tokens, session IDs and CSRF tokens. If an entry cannot be written, the action stays done, the failure goes to the container's log and a warning is shown.
- **Vulnerability reports:** handled privately via GitHub's security advisories, as described in `SECURITY.md`.

## Deployment

`compose.example.yaml`:

```yaml
services:
  sambadrome:
    image: ghcr.io/hendrikwhansen/sambadrome:1
    container_name: sambadrome
    environment:
      PUID: "1000"
      PGID: "1000"
      TZ: "Europe/Copenhagen"
      WEBUI_URL: "http://${LAN_IP}:8445"   # shown in the log, together with the setup token
    ports:
      - "${LAN_IP:?Set LAN_IP in .env to the host's LAN address}:445:445"
      - "${LAN_IP}:8445:8080"   # the web UI, unencrypted. See the README for a reverse proxy with TLS
    volumes:
      - ./config:/data/config
      - ./samba-state:/var/lib/samba
      - ./shares:/shares   # the left side can be a folder on another disk
      # - /mnt/disk1/files:/storage/files
      # - /mnt/disk2/media:/storage/media   # another place for shares. See "Where the files are stored" in the README
    cap_drop:
      - ALL
    cap_add:   # the few of root's privileges that Sambadrome needs
      - CHOWN   # give the configuration and new share folders their owner
      - FOWNER   # set permissions on files that belong to other users
      - DAC_OVERRIDE   # reach those files whatever their permissions are
      - SETUID   # run the web UI and other programs without root
      - SETGID
      - KILL   # stop the programs that run without root
      # Docker before 20.10 and some other container engines also need NET_BIND_SERVICE, for port 445.
    security_opt:
      - no-new-privileges:true
    restart: unless-stopped
```

The container drops all of root's capabilities except those listed, and cannot get new privileges. With host networking it also needs `NET_BIND_SERVICE`, and `SYS_CHROOT` for mDNS.

Until v1.0 is released, `compose.example.yaml` in the repository uses the `edge` tag, which follows `main`. It switches to `:1` with the v1.0 release (epic 10).

With network discovery, use `compose.discovery.example.yaml` instead: it has `network_mode: host`, no `ports:`, and `LAN_IP`, `DISCOVERY` and optionally `SERVER_NAME`. The README's section [Network discovery](README.md#network-discovery) explains the ports, the firewall, a host that already runs Avahi or `wsdd`, and the reverse proxy.

`LAN_IP` is set in `.env` to the host's LAN address, for example `192.168.1.10`. After the first `docker compose up -d`, open the web UI and complete the wizard with the setup token from `docker logs sambadrome`. `docker compose` refuses to start without `LAN_IP`, so that the ports are never published on every address of the host. With a reverse proxy and TLS, the web UI has no port of its own and `TRUSTED_PROXY` names the proxy: the [README](README.md#reverse-proxy-with-tls) has an example with Caddy.

| Volume | Contents | Back up? |
|---|---|---|
| `./config` | `config.json`, `admin.json`, `session.key`, `audit.log` and `audit.log.1`. Owned by user ID 64000 (`webui`) and group `PGID`, with no access for others. | Yes |
| `./samba-state` | Samba's `passdb.tdb` and related files | Yes |
| `./shares` | The storage `shares`: the data itself, one subfolder per share | Yes |
| `/mnt/disk2/media` | An optional further storage, mounted at `/storage/media` | When you choose to |

Each folder that is mounted directly below `/storage` is a further storage, and the left side of `:/shares` can be a folder on another disk. `./shares:/shares` can be left out when there are other storages and no share is in it. The volumes use the short form, so that one disk that is not mounted does not stop the others. The README's section [Where the files are stored](README.md#where-the-files-are-stored) has the details.

When a share is created for a folder that already exists, Sambadrome leaves the folder as it is and warns if `PUID`/`PGID` cannot use it.

## Migrating from dockurr/samba

1. Stop the existing Samba container.
2. Move its data folder (the one mounted at `/shared` or `/storage`) to `shares/<name>` in the new stack. Change the owner to `PUID`/`PGID` with `chown -R` if it is another one.
3. Start Sambadrome, create the same user with the same password, and create a share with the same name and `path: <name>`, with the CLI or the web UI.
4. Clients connect to `\\<server>\<share>` as before. Neither path nor login changes.

## Roadmap

Each milestone is broken into epics in [docs/epics](docs/epics/README.md).

| Version | Contents | Epics |
|---|---|---|
| v0.1 | Image with Samba, s6-overlay and Node. `config.json` is turned into `smb.conf`. Shares and users are managed with a CLI (`docker exec`) on top of `smbctl`, without a web UI. CI builds the image and pushes `edge` to GHCR. | 01, 02 |
| v0.2 | Web UI: first-run wizard, login, users, shares and access. | 03, 04 |
| v0.3 | Status (`smbstatus`), audit log and better error messages. | 05 |
| v0.4 | Opt-in network discovery (WS-Discovery and mDNS) with host networking and interface binding in `smb.conf`. | 06 |
| v0.5 | A new look for the web UI, and a fix of the form for a new share. | 09 |
| v0.6 | The image is published with a version tag, and tested on a real Linux server before v1.0. | 08 |
| v0.7 | Time Machine shares with a size limit, so that Macs can back up to the server (`vfs_fruit`). | 11 |
| v0.8 | Several storage roots, set in `compose.yaml`, so that shares can be on different disks. Deleting a share's files with the share. Time Machine as a setting that can be turned on and off for any share. SMB 2.0.2 for older devices, such as scanners. | 12, 13, 04 |
| v1.0 | Hardened security, integration tests in CI, documentation, README and SECURITY, multi-arch release images with attestations on GHCR, and daily updates that are released by themselves. | 07, 10 |
| Later | Recycle bin (`vfs_recycle`), config export and import, OIDC login (for example Authelia behind a reverse proxy), separate UIDs per user, SFTP, WebDAV, possibly a mirror on Docker Hub. | – |

## Success criteria

- A new share and a new user can be created and used from Windows in under a minute, without touching a terminal.
- `docker compose down && docker compose up -d` keeps all shares, users and passwords.
- An invalid configuration never reaches `smbd`: `testparm` stops it, and the old configuration keeps running.
- No code path sends user input through a shell.
- Someone who has never seen the project can get it running from the README with `docker compose up -d` and the published image.

## Open questions

- Should the image be able to serve TLS itself (for example with a self-signed certificate), or always rely on a reverse proxy?
- If SFTP is added: how should SSH passwords be stored alongside Samba's, and should users get SSH keys instead?

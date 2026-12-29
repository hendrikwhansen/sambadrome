# Security

This document is for anyone who wants to decide whether Sambadrome is safe enough for them: what it protects, against whom, what it expects of the host, the network and a reverse proxy, what in the container runs as root, and which risks remain. How to report a vulnerability is in [SECURITY.md](../SECURITY.md).

## What Sambadrome protects

- **The files in the shares:** only the users that have been given access to a share can read or write it over SMB. The folders are in one or more storages: `/shares`, and each folder that `compose.yaml` mounts directly below `/storage`.
- **The SMB passwords:** Samba keeps them as hashes on the volume `samba-state`. They are never in `config.json`, the logs or the audit log.
- **The admin login:** whoever has it decides who reaches every share.
- **The host:** a fault in Samba or in the web UI should not give more than the container has, which is kept small.

Sambadrome is made for a trusted LAN, never for the internet.

## Who it protects against

### Another machine on the LAN

**What it sees:** port 445 (SMB) and the port of the web UI, on the LAN address only. With `DISCOVERY` on, it also sees:

| Port | What | What it tells |
|---|---|---|
| UDP 3702 and TCP 5357 | WS-Discovery (`wsd`, `all`) | That there is a server, its name and its LAN address. |
| UDP 5353 | mDNS (`mdns`, `all`) | That the server has SMB, its name and its LAN address, and the names of the visible Time Machine shares. Avahi's socket for this port is on every address of the host, but it only sends and answers on the LAN interface. |

`wsdd` also uses one random UDP port on the LAN address. Other shares, hidden shares and users are not announced, and SMB does not list shares or users without a login. Discovery needs host networking: see [What host networking means](../README.md#what-host-networking-means).

**What stops it:** there is no guest access to any share, and without a valid user name and password SMB gives no user names, no list of shares and no account details, also not about a hidden share whose name is known (`restrict anonymous = 2`). SMB is at least version 2.0.2 and SMB 1 is refused, a new installation can only be claimed with the setup token from the container's log, and wrong passwords in the web UI are limited (10 in 15 minutes from one address, 100 in total).

**What remains:**

- **An old announcement can stay.** If Sambadrome cannot replace Avahi's file for the Time Machine shares, it removes the file, so that no Time Machine share is announced, and warns. Only if it cannot remove it either does the old file stay until a later change or start can write it, and the warning says so. A share that has since been hidden or deleted can then still be announced by name. The same can happen, without a warning, if the file is removed and made again within the same second, and Avahi is too busy to look in between: for example when the only visible Time Machine share is deleted and another is added right after. Avahi then announces the old names until the announced shares change again, or a restart.
- **Anyone who reaches port 445 can still learn some things without a password:** that there is a Samba server, its host name and workgroup, the SMB versions it speaks and its clock. Samba still accepts an anonymous session, but refuses to connect it to anything. It does answer differently for a share that exists than for one that does not, so **somebody who guesses the name of a share, hidden or not, learns that it exists**, but nothing else about it. Do not put anything secret in the name of a share.
- **SMB passwords can be guessed without limit.** The limit on wrong passwords is for the web UI only: Samba does not lock an account, and SMB logins are not in the audit log. A guesser from outside must also guess the user names, but they are not meant as secrets, so SMB users need long passwords.
- Without a reverse proxy, the admin password and the session cookie are sent unencrypted.
- SMB encryption is not demanded, and neither is signing: it is up to the client. A client that only knows SMB 2.0.2 or 2.1 cannot encrypt. SMB 2.0.2 signs in the same way as 2.1 (HMAC-SHA256). A newer client still uses the newest version that both sides know.
- Somebody can block new logins to the web UI for everyone for 15 minutes, with 100 wrong attempts from several addresses, and can do it again.

### An SMB user

**What stops them:** they only get the shares and the level (read, or read and write) that they were given. They cannot use the web UI, and their account has no login on the system.

**What remains:**

- Users who can write to a share can change and delete everything in it, also what others saved, and can fill the disk. All files belong to one owner, and there are no quotas. A Time Machine share may have no limit, and backups can then fill the disk. A limit is only what Samba tells every client. It does not stop a user from writing more.
- Two shares may use the same folder in a storage, or one inside the other. Access to one then also reaches those files. This does not apply to a Time Machine share, which has its folder for itself.
- They see the names of the other users and of the visible shares, and account details such as when a password was last set. They also see the name, comment and folder of a hidden share whose name they guess. A hidden share is not protected by being hidden, only by its list of users.
- Users who can write can also store extra information with a file that a list of files does not show (named streams, kept in extended attributes).

### Someone who takes over the web process

The web process is the part that reads what anyone on the LAN sends to the web UI.

**What stops them:** it has no root and no capabilities, and cannot get new privileges. What needs root it can only do through the fixed subcommands of `smbctl`.

**What remains:** it can still do much, also without `smbctl`. It can read files in the shares, change the configuration and the audit log, and see passwords that are typed into the web UI. See [A web process that has been taken over](#a-web-process-that-has-been-taken-over) under "Accepted risks". It can also open connections from the network the container is on. With host networking, that is the host's own network, with the services that only listen on the host itself.

The web UI and the command line look into folders where SMB users write. In the folder of a Time Machine share with a limit, they look at the names, count the parts of the backups and read at most 64 KB of each `Info.plist`. The page that confirms the deletion of a share walks its folder to count the files and their size, for about a second at most, and looks at the names in it to see if there are backups. None of this follows links, and names are shown as text.

### Someone with access to Docker or the volumes

Someone who can use Docker on the host is as powerful as root there. Sambadrome does not protect against that: they can run commands in the container, read the setup token in the log and reset the admin password.

**What remains for you to protect:** `config` and `samba-state`, and every backup of them, must be kept from others. They hold the hash of the admin password, the key of the session cookies and the hashes of the SMB passwords. An SMB password hash is as good as the password for logging in over SMB. The files in the storages can also be read by other accounts on the host, unless a folder above them keeps those accounts out.

## What it expects

- **The host** is kept up to date, and only the administrator can use Docker on it.
- **The storages** are separate folders on the host: no two of them share files (see [Storages that share files](#storages-that-share-files)).
- **The network:** `LAN_IP` is an address on a LAN whose devices you trust, and no port is ever opened to the internet. With host networking, the host's firewall applies to the ports.
- **The reverse proxy:** the web UI is behind a proxy with TLS ([how to](../README.md#reverse-proxy-with-tls)), and `TRUSTED_PROXY` is set to that proxy alone, never to a network where others can connect.
- **The image** is updated. Fixes for Samba come with a new image: pull it and create the container again. The image is built every day with the newest packages from Alpine, and released as a new patch version when any of them changed and all tests pass. npm packages follow when a new version is 7 days old, so that a hijacked package has time to be found.

## The container's privileges

The compose examples drop all capabilities and add back these:

| Capability | What it is for | `compose.example.yaml` | `compose.discovery.example.yaml` |
|---|---|---|---|
| `CHOWN` | Give the configuration and new share folders their owner. | yes | yes |
| `FOWNER` | Set permissions on files that belong to other users. | yes | yes |
| `DAC_OVERRIDE` | Reach those files whatever their permissions are. | yes | yes |
| `SETUID` | Run the web UI and other programs without root. | yes | yes |
| `SETGID` | The same, for their group. | yes | yes |
| `KILL` | Stop the programs that run without root. | yes | yes |
| `NET_BIND_SERVICE` | Port 445 on the host's own network. Docker before 20.10 and some other container engines also need it with `compose.example.yaml`. | no | yes |
| `SYS_CHROOT` | Avahi locks itself in a folder. Not needed with `DISCOVERY` `off` or `wsd`. | no | yes |

- **`no-new-privileges`** is set in both examples: no program in the container can get more rights than the one that started it.
- **The image has no setuid or setgid programs.**

A `compose.yaml` without `cap_drop`, `cap_add` and `security_opt` still works, but has Docker's wider default.

## Read-only root file system

It is not supported in v1.0, because the container writes under `/etc` while it runs: `init-samba` writes `/etc/passwd`, `/etc/group`, `/etc/shadow` and `/etc/avahi/hosts`, `stage2-hook` writes under `/etc/s6-overlay`, and `smbctl` writes `/etc/samba/smb.conf`, writes and removes `/etc/avahi/services/timemachine.service`, and adds and removes accounts. All shares, users and settings are on volumes, which are writable in any case.

## How it is checked

- Tests send difficult values (line breaks, `..`, quotes, shell characters, very long values and more) through every name and text field of the web UI, the command line, `config.json` and `smbctl`. A test fails if the code starts a command through a shell.
- A test compares the privileges of the compose examples with those the tests run with, and checks the capabilities of the running processes.
- CI runs `npm audit` on the production dependencies, scans the amd64 image with [Grype](https://github.com/anchore/grype) before anything is published, and runs ShellCheck on the shell scripts. The scan fails on high and critical vulnerabilities that have a fix. Exceptions, with a reason, are in [`.grype.yaml`](../.grype.yaml).
- The newest version is scanned in the same way every day, so that new vulnerabilities are found when nobody changes the code. When the fix is in a package that the daily update takes, it is released the same day. A fix for an npm package that is less than 7 days old is not taken yet: the daily run then fails every day, which tells the maintainer, and other updates are still released. In those days a push to `main` fails too. The maintainer can take such a fix at once by updating the package by hand. It is then kept, but the other npm packages may have to wait until it is 7 days old. Alpine packages never wait for that.
- The image that is published is the one that was tested, with the same digest. Only the jobs that publish it and give it its version tags can write to the registry, and no npm package and no scanner runs in them. The GitHub Actions are pinned by commit.
- Every image that is published has signed attestations: its provenance (which workflow built it, from which commit) and a list of what is in it for each architecture (SBOM). `gh attestation verify oci://ghcr.io/hendrikwhansen/sambadrome:<version> --repo hendrikwhansen/sambadrome` checks the provenance, and with `--predicate-type https://spdx.dev/Document/v2.3` added it checks the SBOMs. Versions before 1.0.0 have none.

## What runs as root

The web UI and the command line run as the user `webui`, without root. s6-overlay, from Alpine's package, runs as root and starts and watches the services. These are the parts of Sambadrome that run as root:

| Script or service | What it does | Who can start it |
|---|---|---|
| `/usr/local/bin/smbctl` | Creates and deletes accounts, sets Samba passwords, writes `smb.conf`, creates folders in a storage (`/shares`, or a folder mounted directly below `/storage`), deletes the folder of a deleted share (see below), disconnects clients and reads Samba's status. `apply` accepts a Time Machine share with or without a limit, and refuses a limit on a share that is not for Time Machine. It also writes or removes `/etc/avahi/services/timemachine.service`, from the `smb.conf` it has checked, so the web process cannot choose anything else in it. | `webui`, through the service `smbctl`. Root in the container. |
| Service `smbctl` | Listens on a Unix socket and starts `smbctl` as root for the user ID 64000. It starts no other program. | The container, at start. |
| `init-samba` | Prepares the container before Samba starts: the user `shareowner`, the owners and permissions of the volumes and the network settings. It also finds the storages in the container's mounts and writes their names to `/run/sambadrome-storage/names`, where only root can change them. `smbctl` accepts folders in those storages only. A storage name that cannot be used, or two storages that share files, stops the container. | The container, at start. |
| `stage2-hook` | Adds the discovery services that `DISCOVERY` asks for. | The container, at start. |
| `healthcheck` | Asks `smbd` and the web UI whether they answer. | Docker, every 30 seconds. |
| Service `smbd` | Runs Samba, which serves each client as `shareowner`. | The container, at start. |
| Service `webui` | Starts the web UI and drops root before any of its code runs. | The container, at start. |
| Service `wsdd` (only with discovery) | Announces the server to Windows. Drops root before `wsdd` runs. | The container, at start. |
| Service `avahi` (only with discovery) | Announces the server with mDNS. `avahi-daemon` drops root by itself. | The container, at start. |
| `sambadrome` and `reset-admin` | The command line tool. Drops root before any of its code runs. | Whoever can run `docker exec`. |

The environment variables of these scripts come from whoever starts the container. That person has root on the host anyway.

### Deleting the folder of a share

Folders directly in a storage can only be renamed and removed by root, so `smbctl` has two subcommands for `share del --delete-files`. Their first argument is the name of a storage, never a path, and the folder is relative to that storage:

- `share-setaside <storage> <folder>` renames the folder, **as root**, within the same parent folder, to `.sambadrome-deleting-` and six random letters and digits. Nothing in it changes: it is only renamed, never copied. When the file system refuses the rename as one across devices, the folder stays as it is and the files are kept. That takes an unusual setup, such as a folder in a lower layer of an overlayfs, for example one that comes from an image, where the kernel's `redirect_dir` is off. Where it is on, such a folder is renamed and deleted like any other.
- `share-purge <storage> <folder>` accepts only a folder with such a name. It deletes the content **as `shareowner`** (`PUID`/`PGID`), so it deletes nothing that an SMB user with write access to the folder could not delete. Links are removed, never followed. Only the empty folder itself is removed by root, with `rmdir`. What `shareowner` cannot delete stays.

Both refuse, and change nothing, when the storage is not in the file that `init-samba` wrote, when the text of the path is invalid, when a part of it is a link or not a folder, when it has several spaces in a row, when the folder or one below it is a mount point (read from `/proc/self/mountinfo`, so also a bind mount of the same disk), and when a share in the installed `smb.conf` uses the folder, one inside it or one above it, also a share in another storage that reaches it through a link.

The third subcommand that takes a folder, `share-mkdir <storage> <folder>`, refuses the same storages, and creates a folder only when it is on a mount: something must be mounted at the folder of the storage, or between it and the new folder. Files anywhere else are in the container itself, and are lost when it is deleted.

## Accepted risks

### A web process that has been taken over

Sambadrome assumes that someone may find a way to take over the web process. That must not give them root in the container, accounts that Sambadrome did not create, folders outside the storages or settings in `smb.conf` that Sambadrome does not write. What it does give them is listed here.

**It can use everything `smbctl` offers.** It can create users, give them access to every share, change passwords, delete users, disconnect clients, and create and delete folders in the storages. It can only name a storage that is in the file that `init-samba` wrote and that only root can change, so it cannot add one. This is accepted: it is what the web UI does.

**It can delete the files in the shares.** It can install an `smb.conf` without a share, and then set aside and delete that share's folder, or any other folder in a storage that is not a mount point and has none below it. The content that it can delete this way is what `shareowner` can write, which it could also delete over SMB, by giving itself a user with access. Root does two things for it that SMB write access does not: it renames a folder, also one that belongs to another account (the content stays, under the new name), and it removes a folder that is empty, whoever owns it. This is accepted: deleting a share with its files is something the administrator asks for in the web UI or on the command line. Keep a backup of what must not be lost.

**It reaches the files and the configuration without `smbctl`.**

- It can read every file in the shares that others may read. That includes what SMB users save, because Samba creates files with the mode 0664 and folders with 0775.
- It owns `/data/config`. It can read and replace `admin.json` and `session.key`, change `config.json`, and change everything else there, including the audit log, which it can also delete. The audit log is therefore no proof against someone who has taken over the web UI.
- It sees every password that is typed into the web UI.

This is accepted: it could give itself access to every share anyway, it must write its own configuration, and it must receive passwords to pass them on. Stricter permissions on the files would also keep other programs on the host from reading them.

**It can block the web UI and the command line.** Only 40 calls to `smbctl` can run at the same time, and a call can be kept waiting or be given a very long list of users. That blocks the web UI and the command line, or uses much memory. Samba keeps running, and Docker can limit the memory of the container.

**It decides what the health check reads.** The health check runs as root and asks the web UI for a file. A web process that has been taken over can answer with anything, also a redirect to another address, which the check follows. Nothing of the answer is kept or run. This is accepted: the web process can make such requests itself, and only a fault in the program that reads the answer (BusyBox `wget`) would give it more.

### Samba's module for Macs is used for every client

Samba's modules `vfs_fruit` and `vfs_streams_xattr` handle the files of all shares, also when no Mac uses the server. It is more code that reads what SMB users send, and `vfs_fruit` had a serious fault in the past (CVE-2021-44142, fixed in Samba 4.15.5 and later). This is accepted: the settings must be the same for all shares, and turning them on and off with the first and last Time Machine share could make a Mac lose sight of information it has stored. Fixes come with a new image.

### Storages that share files

Deleting the files of a share must not delete files that belong to a share in another storage, and access to a share must not reach them. `init-samba` therefore compares the mounts of the storages, also those mounted inside them, at every start: two storages that are the same folder on the host, or one inside the other, stop the container. It reads this from `/proc/self/mountinfo`, so it finds only what the kernel shows there. It cannot find, for example, a mergerfs volume that is one storage while one of its disks is another, or two folders of one NFS mount where one is inside the other. Sambadrome then treats them as separate: a share in one can reach and delete the files of a share in the other. This is accepted: only the administrator can set up storages, in `compose.yaml`.

### A link that is put into a share folder on the host

Samba only gets a share whose folder is really inside the storage that its path is in: a link from one storage to another is refused. This is checked when the configuration is applied: at every start and every change. If someone on the host later replaces a share folder, or a folder above it, with a link, Samba follows it. SMB users cannot do this: Samba refuses them to create links, also with the SMB3 unix extensions. It takes write access to the folder on the host, and is accepted because whoever has that can change the files anyway.

### Two direct calls to smbctl at the same time

The web UI and the command line take turns, but `smbctl` has no lock of its own. Someone who calls it directly, past both of them, can make two changes disturb each other, so that accounts or `smb.conf` are not as `config.json` says. The next start puts that right. This is accepted: only root in the container and the web process can call `smbctl`.

### Values that only a direct call to smbctl accepts

The web UI and the command line are stricter than `smbctl`. A direct call can do this, which they refuse:

- Set a password that is longer than 127 characters (`smbctl` allows 254 bytes) or is not valid UTF-8. That only makes a password that is hard or impossible to type.
- Write, with `apply`, a share comment that is longer than 128 characters, or a comment or folder with a Unicode character such as a line separator, which the web UI counts as a control character. It stays on its line, and Samba does not read it as a line break.
- Write, with `apply`, a share folder where a name starts with a space, or ends with one before a `/`, or is longer than 255 bytes, or a path that is longer than 1024 bytes. The folder is still inside its storage, unless a link was put there on the host (see above). `share-mkdir` refuses these, and a share whose folder does not exist cannot be used.
- Write, with `apply`, a list of users of a share that names a system account, such as `root`, or an account that does not exist. System accounts have no SMB password, so nobody can log in as them.
- Write, with `apply`, a Time Machine share whose folder is also used by another share. That can spoil the backup, but gives no access to anything else.

This is accepted: whoever can call `smbctl` can already give every SMB user access to any folder in a storage, so nothing is gained by it.

### PUID and PGID that belong to another account

`PUID` and `PGID` may be the ID of an account or a group that comes with Alpine or its packages, for example 101, which `wsdd` uses. Only Sambadrome's own IDs are refused, because an ID such as the group 100 is common on hosts and must work.

A program that runs with such an ID gets more than it needs. It can already read the files in the shares that others may read. With the user ID it could also write in the shares. With the group ID it could also write there, and read `config.json` and the audit log, but never `admin.json` or `session.key`. The other way round, `shareowner` gets the rights of the group, for example to read the list of accounts with the group `shadow`, which holds no password hashes here. This is accepted: it takes a fault in that program first. Choose IDs that are your own to avoid it.

### A deletion that was interrupted

A container that is stopped while the files of a share are deleted can leave a folder named `.sambadrome-deleting-…`. No share uses it, and it can be deleted by hand.

### Folder names with several spaces in a row

Samba reads several spaces in a row in `smb.conf` as one. A share for the folder `My  Files` (two spaces) therefore shows the folder `My Files` (one space), and the two can hold different things. Someone who creates such a share can give its users access to other files than intended. The folder is still inside its storage, unless a link was put there on the host (see above). Until this is changed, do not use folder names with two spaces in a row.

### Versions that nobody has looked at

The daily update releases new versions without a person looking at them. A fault in a new package that the tests do not find reaches those who update. The integration tests run on amd64, and arm64 only gets the smoke test. This is accepted: a security fix that waits for a person would often wait longer. A version is never overwritten, so it is always possible to go back to the one before.

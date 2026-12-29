# Sambadrome

A Docker image that runs Samba together with a small web UI. Shares and users are created, changed and removed in the browser, without editing `smb.conf` and without restarting the container.

![The page of a share in the web UI, with the list of users who have access](docs/screenshot.png)

- **Shares and users in the web UI**, or with the same commands on the [command line](#the-command-line). Each user gets read or read/write access to each share, and every change takes effect at once.
- **One owner for all files** on the host, whichever user writes them.
- **Several disks:** choose for each share [where its files are stored](#where-the-files-are-stored).
- **Time Machine:** Macs can [back up to a share](docs/time-machine.md), with or without a size limit.
- **Found on the network** by Windows, macOS and Linux, when you [turn that on](#network-discovery).
- **Status and audit log:** who is connected, which files are open, and who changed what.
- **Few privileges:** the web UI runs without root, and the container drops the privileges it does not need. See [docs/security.md](docs/security.md).

For `linux/amd64` and `linux/arm64`, so also for a Raspberry Pi 4 or 5. Free for everyone, under the [MIT license](LICENSE).

## Quick start

You need a Linux machine with [Docker Engine](https://docs.docker.com/engine/install/) and its Compose plugin. Port 445 must be free, so stop another Samba server first (to replace `dockurr/samba`, see [Moving from dockurr/samba](#moving-from-dockurrsamba)).

1. Make a folder, and fetch the two example files:

   ```sh
   mkdir sambadrome && cd sambadrome
   curl -fsSo compose.yaml https://raw.githubusercontent.com/hendrikwhansen/sambadrome/main/compose.example.yaml
   curl -fsSo .env https://raw.githubusercontent.com/hendrikwhansen/sambadrome/main/.env.example
   ```

2. Set `LAN_IP` in `.env` to the machine's own address on your network, such as `192.168.1.10`. `ip -4 addr` lists the addresses. Then start it:

   ```sh
   docker compose up -d
   docker logs sambadrome
   ```

3. Open the address that the log shows (`http://<LAN_IP>:8445/setup`), and set the admin password with the setup token from the log. The user name is `admin`.
4. **Users**, "New user": create the user `alice` with a password.
5. **Shares**, "New share": create the share `Data` with the folder `data`.
6. On the page of the share that opens, give `alice` read/write access.

Connect as `alice` to `\\192.168.1.10\Data` on Windows, or `smb://192.168.1.10/Data` on macOS and Linux, with your own address. The files are in `./shares/data`. To put them on another disk, see [Where the files are stored](#where-the-files-are-stored).

Sambadrome is made for a network that you trust. Never open its ports to the internet.

### Updating

An update only reaches your server when the image is pulled and the container is created again:

```sh
docker compose pull
docker compose up -d
```

Connected clients are disconnected for a few seconds. Shares, users and passwords are kept. Back up `./config` and `./samba-state` first (see [Good to know](#good-to-know)).

### Which version to choose

The tag in the `image:` line of `compose.yaml` decides which updates you get:

| Tag | What you get |
|---|---|
| `1` | Every update, also new features. The examples use it. |
| `1.0` | Only patch versions: updated packages and corrections. |
| `1.0.0` | Never changes. |

`latest` is the newest version of all, also a future 2.0. `edge` is the newest commit on `main`, and is not for production use.

A new patch version comes when a package in the image has been updated, which can be several times a week. What changed is in the [releases](https://github.com/hendrikwhansen/sambadrome/releases). A published version is never overwritten, so you can go back: write its number, such as `ghcr.io/hendrikwhansen/sambadrome:1.0.0`, and run `docker compose up -d`.

## The command line

The `sambadrome` command does the same as the web UI, for example in scripts:

```sh
docker exec -it sambadrome sambadrome user add alice
docker exec sambadrome sambadrome share add Data --path data --comment "Shared files"
docker exec sambadrome sambadrome access grant Data alice rw
docker exec sambadrome sambadrome share add Mac-alice --time-machine 500   # Time Machine with a limit of 500 GB
docker exec sambadrome sambadrome share edit Data --time-machine no-limit  # turn it on for a share that exists, without a limit
```

`--time-machine off` turns Time Machine off again. See [Back up a Mac with Time Machine](docs/time-machine.md).

`share del` keeps the share's folder and files. With `--delete-files`, it deletes the folder and everything in it too. **This cannot be undone**, and no question is asked:

```sh
docker exec sambadrome sambadrome share del Data --delete-files
```

It refuses, and keeps the share, when another share uses the folder, one inside it or one above it, when the folder or one below it is a mount point, when the name of the folder has several spaces in a row, or when the disk that the share is stored on is not mounted. The files are deleted with the same rights as SMB users have (`PUID`/`PGID`), so files that belong to another account can be left. A warning then says where they are. A large folder takes a while, and the name of the share can be used again meanwhile. Interrupting the command, for example with Ctrl-C, does not stop the deletion. The audit log has a line when the deletion starts and another with the outcome, which is missing if the command was interrupted. If the container is stopped during a deletion, a folder named `.sambadrome-deleting-…` can be left where the share's folder was, and you can delete it by hand.

With `-it`, the command asks for the password twice. In a script, use `-i` and give the password as the first line on stdin, never as an argument:

```sh
printf '%s\n' "$PASSWORD" | docker exec -i sambadrome sambadrome user add alice
```

`docker exec sambadrome sambadrome --help` lists every command: `user list|add|passwd|enable|disable|del`, `share list|add|edit|del`, `access grant|revoke` and `storage list`, plus `status` and `reset-admin`. Warnings and notes go to stderr, and the exit code is 0 when the command is done. If a disk does not answer, a command that asked it still does its work, but can end up to 15 seconds later with exit code 137.

`sambadrome status` shows whether `smbd` runs, the Samba version, who is connected and which files are open, for example:

```text
smbd is running (Samba 4.21.0).

Connections:
USER   ADDRESS       PROTOCOL  ENCRYPTION  SHARE  SINCE
alice  192.168.1.20  SMB3_11   off         Data   2026-12-21 14:03:05

Open files: none
```

It also warns on stderr about a storage that is gone or whose disk is probably not mounted (see [Where the files are stored](#where-the-files-are-stored)). It exits with 1 when `smbd` is not running or its status cannot be read. A failed command prints `error: …` on stderr and, for a known Samba error, `detail: …` with Samba's own text.

## What to expect

- **Made for the owner's own needs.** Sambadrome is maintained with little time. Issues and pull requests are welcome, but may never be answered, reviewed or merged. If you want to go in another direction, fork it: the license lets you.
- **Linux only.** Docker Desktop on Windows and macOS is not supported as a host. Clients can be Windows, macOS, Linux, phones, scanners and media players.
- **Not tried in real life:** Time Machine and several storages are covered by automated tests, but have not been tried with a real Mac, or on a server with two disks. Try a restore before you rely on a backup.
- **What it does not do:** join a domain (Active Directory, LDAP), manage files in the browser, take backups, or serve files over the internet.

## Where the files are stored

The folders of shares are in a _storage_: a folder on the host that is mounted in the container. `./shares`, beside `compose.yaml`, is mounted at `/shares` and is the storage `shares`. You can put the files on another disk, or use several. That is set in `compose.yaml`, not in the web UI, and takes effect with `docker compose up -d`.

### All files on another disk

Only the left side of `:/shares` changes:

```yaml
volumes:
  - ./config:/data/config
  - ./samba-state:/var/lib/samba
  - /mnt/disk1/shares:/shares
```

Move the files that you already have first, with the container stopped. Check that the disk is mounted, and run this in the folder where `compose.yaml` is:

```sh
docker compose down
sudo rsync -aX ./shares/ /mnt/disk1/shares/
# now change the line in compose.yaml
docker compose up -d
```

`-a` keeps the owners and permissions, and `-X` the extended attributes. Keep the slashes at the end. When you have checked the files, you can delete `./shares`.

### Several disks

Each folder that is mounted directly below `/storage` is a storage, with the name of that folder:

```yaml
volumes:
  - ./config:/data/config
  - ./samba-state:/var/lib/samba
  - ./shares:/shares                    # the storage "shares"
  - /mnt/disk1/files:/storage/files     # the storage "files"
  - /mnt/disk2/media:/storage/media     # the storage "media"
```

- The line `./shares:/shares` can be left out when there are other storages and no share is in `shares`.
- A name is 1 to 32 letters (A-Z), digits, `-` or `_`, starts with a letter or digit, and is not `shares`. Capital and small letters are not told apart. A name that cannot be used stops the container, and `docker logs sambadrome` says which one.
- Two storages must not share files: they cannot be the same folder on the host, or one inside the other. The container then stops. Some overlaps cannot be seen from the container, such as a mergerfs volume and one of its disks, or two folders of one NFS mount where one is inside the other. Do not set up such storages: deleting a share in one could delete the files of a share in the other.

With several storages, you choose one for each new share: in the web UI with "Storage", and on the command line with `--storage`:

```sh
docker exec sambadrome sambadrome share add Films --storage media
docker exec sambadrome sambadrome storage list
```

```text
NAME    FOLDER          FREE    SHARES  STATE
shares  /shares         120 GB  1       available
files   /storage/files  1.4 TB  0       available
media   /storage/media  3.2 TB  1       available
```

### Adding a storage later

Make the folder on the disk, such as with `sudo mkdir /mnt/disk2/media`, add its line under `volumes:` in `compose.yaml`, and run `docker compose up -d`. The shares that you have stay where they are. From then on there are several storages, so the storage must be chosen for each new share.

Removing a line makes the shares in that storage unavailable. Nothing is deleted, and they come back when you put the line back.

### A disk mounted below `/shares`

A line such as `- /mnt/disk2:/shares/disk2` also works, with a share in the folder `disk2/films`. `/storage` is the better way: Sambadrome shows the free space of each storage, asks which one a new share is to be in, and says when one is gone. If only folders below `/shares` are mounted, and not `/shares` itself, a new share must be inside one of them.

### Backing up some of them

A storage is a whole folder on the host, so you can back up some storages and leave out others without a list of shares to keep up to date. With [restic](https://restic.net), run this in the folder where `compose.yaml` is, to back up `shares` and `files`, but not `media` on `/mnt/disk2/media`:

```sh
sudo restic -r /mnt/backup/restic backup ./config ./samba-state ./shares /mnt/disk1/files
```

- Always include `config` and `samba-state`: the shares, the users and their passwords are there.
- Leave out `./shares` when you have no `/shares` line.
- A new share in a storage that is backed up is included by itself.

### When a disk is not mounted

If a disk is not mounted on the host when the container starts, it depends on the volume what Docker does:

| Volume | When the disk is not mounted on the host |
|---|---|
| Short form, such as `/mnt/disk2/media:/storage/media` | Docker creates the empty folder `/mnt/disk2/media` on the system disk and mounts it. |
| Long form with `create_host_path: false` and a folder on the disk | Docker refuses to start the container, and creates nothing. |

With the short form, which the examples use, one missing disk does not stop the others. When a storage has shares and none of their folders exist, Sambadrome takes it that the disk is not mounted: it says so on the dashboard, on the pages of those shares, in the log and in `sambadrome status`, and it refuses new shares there, so that new files do not fill the system disk.

**It cannot find this out** for a storage without shares, for a disk that is mounted below `/shares` while other shares in `shares` have their folders, or for a share whose folder is itself a mount point. A new share can then be made on the system disk, and its files are hidden when the disk is mounted again.

To be safer:

- Mount a folder on the disk, such as `/mnt/disk2/media`, and not the disk itself (`/mnt/disk2`). The folder is then only there when the disk is, unless Docker or something else creates it. With the short form, Docker does create it, so this only protects together with the long form and `create_host_path: false`, shown below. If Docker has already made an empty folder on the system disk, remove it first, while the disk is not mounted, or the container starts with it all the same. Use `rmdir`, such as `sudo rmdir /mnt/disk2/media`, which only removes an empty folder. If it says that the folder is not empty, files have been written to the system disk: move them somewhere safe first.
- Create a share in a new storage right away, so that Sambadrome can tell when the disk is missing.
- If you would rather have no shares at all than a container that runs without a disk, use the long form:

  ```yaml
  volumes:
    - type: bind
      source: /mnt/disk2/media
      target: /storage/media
      bind:
        create_host_path: false
  ```

  The price: one missing disk takes all shares down. After a reboot without the disk, the container stays stopped, and `restart: unless-stopped` does not try again, also not when the disk is mounted later. Start it with `docker start sambadrome`. It only helps with a folder on the disk: the disk's own mount point (`/mnt/disk2`) is there also without the disk.

The container does not see a disk that is mounted after it has started. After mounting the disk, run `docker restart sambadrome`.

### File systems

A storage needs a file system with owners, permissions and extended attributes. ext4, XFS, Btrfs and ZFS have them. FAT and exFAT do not: a new share cannot be created there, because its owner cannot be set ("Operation not permitted"). A network drive may refuse to change owners too.

### Moving a share to another storage

Sambadrome does not move shares, but you can do it by hand, and the access list is kept. This moves a share with the folder `films` from `shares` to the storage `media`. Run it in the folder where `compose.yaml` is:

1. Stop the container: `docker compose down`.
2. Copy the folder: `sudo rsync -aX ./shares/films/ /mnt/disk2/media/films/`. The new folder must not be there before. If the folder has several levels, such as `video/films`, first create the ones above it in the new storage.
3. Edit `config/config.json` with `sudo`: add `"storage": "media",` after the `"path"` line of the share. To move a share to `shares`, remove its `"storage"` line instead.
4. Start the container, with `docker compose up -d`, and check the files.
5. Only then delete the old folder, with `sudo rm -r ./shares/films`.

If another share uses the same folder, or one inside it, change that share too, or keep the old folder. If `config.json` is invalid, the container stops, and `docker logs sambadrome` says why.

## A printer or scanner that saves to a share

Many printers and scanners can save what they scan to a share. They log in with a user name and a password, like every other client.

### A user of its own

Create a user `scanner` and a share `Scans`, and give `scanner` read/write access to that share only:

```sh
docker exec -it sambadrome sambadrome user add scanner
docker exec sambadrome sambadrome share add Scans
docker exec sambadrome sambadrome access grant Scans scanner rw
```

With several storages, add `--storage <name>` to `share add` (see [Where the files are stored](#where-the-files-are-stored)). The web UI can do the same: "New user" under **Users**, "New share" under **Shares**, and "Read/write" under "Access" on the page of the share.

The password is stored in the device. With a user of its own, somebody who gets hold of it only reaches this share, so do not use your own user, and do not give `scanner` access to other shares.

The people who are to fetch the files get access to `Scans` with their own users, with read/write access if they are to move or delete them:

```sh
docker exec sambadrome sambadrome access grant Scans alice rw
```

### What to type on the device

- The path is `\\192.168.1.10\Scans`, with your server's address. Some devices have two fields instead: the address, `192.168.1.10`, and the name of the share, `Scans`.
- The user name is `scanner`, with its password.

### When it does not work

- Check that the address, the name of the share, the user name and the password are right, and that the user has read/write access to the share.
- Check that the device knows SMB 2.0.2 or newer (see [Versions of SMB](#versions-of-smb)).
- A device that only knows SMB 1 cannot be used as it is. Look for a setting for SMB 2 or SMB 3 on the device, or for new firmware.
- Sambadrome's log does not say when a device was refused for its version of SMB.
- `docker exec sambadrome sambadrome status` shows a device while it is connected, with its version of SMB, such as `SMB2_02` for 2.0.2.
- A device that cannot send a user name and a password cannot be used.

## The web UI

The user name is `admin`. The password is set the first time the web UI is opened, with the setup token that the container writes to its log. A new token is written each time the container starts, until the password is set.

- **Dashboard:** shows whether `smbd` runs, the Samba version, the connections and the open files, and whether network discovery is on, with the server's name. It shows the free space of the [storage](#where-the-files-are-stored), or with several storages the folder, free space, number of shares and state of each, and says when one is gone, when its disk is probably not mounted or when nothing is mounted at all. The status refreshes every 10 seconds and does not keep your login alive. When `smbd` is not running, the dashboard says so and the rest of the page still works.
- **Audit log:** every change to users, shares and access (also one that was rolled back), every login, failed login and logout, the setup (also a wrong setup token), a changed or refused admin password, and `reset-admin` are written to `./config/audit.log` as JSON Lines, and the page "Audit log" shows them, newest first, with a filter by action and target and 50 entries per page. When the file reaches `AUDIT_LOG_MAX_MB` it is moved to `audit.log.1`, and the older `audit.log.1` is deleted. Times are shown in `TZ`. Passwords and the setup token are never written. If an entry cannot be written, the change stays made and a warning is shown.
- **Errors:** known errors from Samba are explained in plain words, with Samba's own text in a closed "Details" element. The original text is also in the container's log.
- **Changed in the meantime:** if shares or users have been changed since a page was opened, in another tab or on the command line, the page refuses to save and asks you to load it again. Nothing is overwritten.
- **Deleting a share** also deletes its folder and files: "Also delete the folder and all files in it" is checked on the page that confirms it, and you type the name of the share to confirm. That **cannot be undone**. Uncheck the box to keep the folder and files; the name is then not needed. The command line is the other way round: `share del` keeps the files unless `--delete-files` is given, because it asks no question, and scripts written for it must not start to delete files. The page shows the folder and how much it holds, counted for about a second ("more than" when there is more). When the files cannot be deleted, for example because another share uses the folder, the page says why, and only the share can be deleted. The files are deleted as with `--delete-files` (see [The command line](#the-command-line)). The page answers when they are gone, which takes a while for a large folder. Closing the browser does not stop the deletion.
- **Forgotten password:** run `docker exec sambadrome reset-admin`. It deletes the admin password, logs everyone out and returns to setup mode with a new token in the log. Shares, users and connected clients are not touched.
- **Limits:** 10 wrong passwords in 15 minutes from one address block that address, and 100 in total block new logins for everyone until the 15 minutes are over. Those who are already logged in are not affected, and restarting the container clears the block.
- **A damaged `admin.json`:** the web UI is closed with a message, and Samba keeps running. Restore the file from a backup, or run `reset-admin`.

### Settings

Set these in `environment:` in `compose.yaml`. An invalid value stops the container with an error in the log.

| Variable | Default | What it does |
|---|---|---|
| `PUID`, `PGID` | `1000` | Owner of the files that clients write. |
| `TZ` | none | Time zone, such as `Europe/Copenhagen`. |
| `WEBUI_URL` | none | Where the web UI is reached, such as `http://192.168.1.10:8445`. Only used to show a link in the log. |
| `TRUSTED_PROXY` | none | The address or network of the reverse proxy, such as `172.30.0.2`. Only requests from there are believed for the visitor's address and HTTPS. Left out, nothing is trusted. |
| `SESSION_IDLE_MINUTES` | `60` | A login ends after this long without use. |
| `SESSION_MAX_MINUTES` | `720` | A login ends this long after it began. |
| `WEBUI_ADDRESS` | `LAN_IP`, or `0.0.0.0` without it | The address the web UI listens on inside the container. |
| `WEBUI_PORT` | `8080` | The port the web UI listens on inside the container. |
| `LAN_IP` | none | The server's own IPv4 address on the LAN, for host networking. SMB and the web UI then only listen there. The container stops when it does not have the address. |
| `DISCOVERY` | `off` | `all`, `wsd` (Windows), `mdns` (macOS and Linux) or `off`. Needs `LAN_IP`. See [Network discovery](#network-discovery). |
| `SERVER_NAME` | the host's name | The name that discovery shows: 1–63 letters, digits and `-`. |
| `AUDIT_LOG_MAX_MB` | `10` | The audit log is rotated at this size in MiB (1–1024). One old file, `audit.log.1`, is kept. |

### Reverse proxy with TLS

On the LAN port, the admin password is sent unencrypted on the local network. To avoid that, put a reverse proxy with TLS in front of the web UI and leave out the web UI's port. This is an example with Caddy, which was checked with `docker compose config` but not started, so treat it as a starting point. `compose.yaml`:

```yaml
services:
  sambadrome:
    image: ghcr.io/hendrikwhansen/sambadrome:1
    container_name: sambadrome
    environment:
      PUID: "1000"
      PGID: "1000"
      TZ: "Europe/Copenhagen"
      WEBUI_URL: "https://nas.example.com"
      TRUSTED_PROXY: "172.30.0.2"   # the address of caddy below
    ports:
      - "${LAN_IP:?Set LAN_IP in .env to the host's LAN address}:445:445"   # no port for the web UI
    volumes:
      - ./config:/data/config
      - ./samba-state:/var/lib/samba
      - ./shares:/shares
    networks:
      - web
    cap_drop: [ALL]
    cap_add: [CHOWN, FOWNER, DAC_OVERRIDE, SETUID, SETGID, KILL]   # see compose.example.yaml
    security_opt: ["no-new-privileges:true"]
    restart: unless-stopped

  caddy:
    image: caddy:2
    ports:
      - "${LAN_IP}:443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./caddy:/data
    networks:
      web:
        ipv4_address: 172.30.0.2
    restart: unless-stopped

networks:
  web:
    ipam:
      config:
        - subnet: 172.30.0.0/24       # choose one that is not in use
          ip_range: 172.30.0.128/25   # other containers get addresses from here
```

`Caddyfile`:

```
nas.example.com {
    tls internal
    reverse_proxy sambadrome:8080
}
```

- `nas.example.com` must point to the server's LAN address in your local DNS.
- `tls internal` makes a certificate that browsers warn about until Caddy's root certificate is installed on the device.
- Caddy sends the visitor's address and HTTPS to Sambadrome by itself.
- `TRUSTED_PROXY` is the proxy's address. Without it, all visitors look like the proxy, so one of them can block the login for all, and the cookie is not marked `Secure`. Do not set it to a network where others than the proxy can connect.
- The web UI must be at the root of its address, not under a path.

**With host networking:** Sambadrome is then the service from `compose.discovery.example.yaml`, with `WEBUI_PORT: "8445"` (the port used below), and has no `networks:`, and the proxy cannot use the name `sambadrome`. Give the network `web` a fixed gateway, set `WEBUI_ADDRESS: "172.30.0.1"` (that gateway) for Sambadrome, use `reverse_proxy 172.30.0.1:8445` in the `Caddyfile`, and set `TRUSTED_PROXY` and `WEBUI_URL` as in the Caddy example above (the compose example has neither `TRUSTED_PROXY` nor a `WEBUI_URL` that fits a proxy: use the `https://` address of the proxy). The gateway must be written out, because Docker otherwise chooses another address from `ip_range` and the web UI cannot start. A network that already exists only gets the new gateway when it is created again: run `docker compose down` and then `docker compose up -d`. The network:

```yaml
networks:
  web:
    ipam:
      config:
        - subnet: 172.30.0.0/24       # choose one that is not in use
          ip_range: 172.30.0.128/25   # other containers get addresses from here
          gateway: 172.30.0.1         # the same address as WEBUI_ADDRESS
```

The web UI is then only reachable from the host itself and its containers, and not on the LAN. The host's firewall must let the proxy in, for example `sudo ufw allow from 172.30.0.2 to 172.30.0.1 port 8445 proto tcp`.

## Network discovery

Discovery lets clients find the server without typing its address: Windows shows it under "Network" (WS-Discovery, with `wsdd`), and macOS and Linux show it too (mDNS/Bonjour, with Avahi). Only SMB, the name, the LAN address and the names of the visible Time Machine shares are announced, never other shares or users. It is off by default, because it needs host networking, and that needs a Linux host. Docker Desktop does not work: its host network is a virtual machine where the computer's LAN address does not exist, so the container stops.

To turn it on, use `compose.discovery.example.yaml` instead of `compose.example.yaml` (the volumes are the same), set `LAN_IP` in `.env` and run `docker compose up -d`. The dashboard and the container's log say under which name the server is announced.

`DISCOVERY` has four values:

- `all`: WS-Discovery and mDNS. The easiest choice.
- `wsd`: WS-Discovery only, for Windows. `wsdd` only gives Windows the name, so Windows must find the address of the name itself, with mDNS, LLMNR or DNS. With `wsd` alone and a name that is not in DNS, the server can be shown and still not open.
- `mdns`: mDNS only, for macOS and Linux.
- `off`: nothing is announced.

`SERVER_NAME` is the name that clients see. Left out, the first part of the host's name is used. The name must be unique on the network. With two servers of the same name, Avahi on the second one logs `Host name conflict for "nas.local", not established.`, and only the first one is found with mDNS. Windows shows both with the same name. Choose another name with `SERVER_NAME`.

### What host networking means

Docker does not publish ports with `network_mode: host`, so Sambadrome keeps SMB and the web UI on `LAN_IP` itself. These ports are used:

| Port | Used by | Listens on |
|---|---|---|
| TCP 445 | SMB | `LAN_IP` |
| TCP `WEBUI_PORT` | The web UI | `LAN_IP`, or `WEBUI_ADDRESS` |
| UDP 3702 | WS-Discovery (`wsd`, `all`) | `LAN_IP` and the multicast group `239.255.255.250` |
| TCP 5357 | WS-Discovery (`wsd`, `all`) | `LAN_IP` |
| UDP 5353 | mDNS (`mdns`, `all`) | Every address, but it only sends and answers on the LAN interface |

`wsdd` also uses one random UDP port on `LAN_IP` for its own messages.

The host's firewall now applies to these ports, unlike with published ports, which Docker lets past it. Open them for your network before you switch from `compose.example.yaml`. Otherwise SMB and the web UI, which worked until then, can become unreachable. For example with ufw and the network `192.168.1.0/24`:

```sh
sudo ufw allow from 192.168.1.0/24 to any port 445,5357,8445 proto tcp
sudo ufw allow from 192.168.1.0/24 to any port 3702,5353 proto udp
```

### When the host already runs Avahi or wsdd

Two daemons of the same kind on one host disturb each other, and SMB and the web UI are not affected:

- When the host already runs Avahi, Sambadrome's Avahi logs `*** WARNING: Detected another IPv4 mDNS stack running on this host.` The server may get another name or not be found.
- When TCP 5357 is taken, `wsdd` logs an error that ends in `Address in use`, keeps running and is not found.

Either stop the host's daemon, or leave that protocol out and let the host announce the server: `DISCOVERY: "wsd"` when the host runs Avahi, and `"mdns"` when it runs a WS-Discovery daemon. With `DISCOVERY: "wsd"` or `"off"`, the Time Machine shares are not announced by the host's Avahi either: on the Mac, connect to the share by its address once (see [Back up a Mac with Time Machine](docs/time-machine.md#on-the-mac)). For Avahi, put this in `/etc/avahi/services/smb.service` on the host:

```xml
<?xml version="1.0" standalone="no"?>
<!DOCTYPE service-group SYSTEM "avahi-service.dtd">
<service-group>
  <name replace-wildcards="yes">%h</name>
  <service>
    <type>_smb._tcp</type>
    <port>445</port>
  </service>
</service-group>
```

The log line `WARNING: No NSS support for mDNS detected` is harmless.

### If Windows does not show the server

- Set the network to "Private" in the Windows network settings. On a public network, Windows normally does not look for other computers.
- Open `\\<name>` in File Explorer, with the name from the container's log. If that works, only the list under "Network" is missing the server, and SMB is fine.
- Check that the host's firewall lets the ports above in.

### If the container stops

With `LAN_IP`, the container stops at once, with an error in `docker logs sambadrome` that lists the addresses it does have, when `LAN_IP` does not exist in it. The reasons are:

- `network_mode: host` is missing.
- `LAN_IP` is not the host's own address.
- The network was not ready yet after a reboot. Docker starts the container again by itself (`restart: unless-stopped`), and the log shows the error a few times.

Do not pass `LAN_IP` to the container with the ordinary setup of `compose.example.yaml`, for example with `env_file: .env`: that setup has no host networking, so the container stops.

## Good to know

- `PUID` and `PGID` are the owner of every file that clients write, whichever user writes it. A folder that already exists is left as it is. If `PUID`/`PGID` cannot use it, the web UI and the command warn, and you fix it yourself with `sudo chown -R <PUID>:<PGID> <folder>`, in the storage's folder on the host (`./shares` for the storage `shares`).
- When access is removed or reduced, a user is disabled or deleted, or a user gets a new password, that user's connections are closed at once. When a share is deleted or made read-only, or Time Machine is turned off for it, all connections to it are closed, and a running backup is interrupted. Everyone else stays connected. When access is raised, nobody is disconnected, and connected clients get the new access when they reconnect. Turning Time Machine on, and adding, changing or removing its limit, disconnects nobody either: it applies when clients reconnect. Clients normally reconnect by themselves.
- A share's name and folder cannot be changed. Delete the share and create it again, and keep the files: in the web UI, uncheck "Also delete the folder and all files in it" on the page that confirms the deletion (on the command line, `share del` keeps them by itself). Access must be granted again.
- Sambadrome uses Samba's settings for Macs on every share, so that a Mac's tags, icons and other extra information are stored with the file, in extended attributes. On ext4 that is limited to about 4 KB for each file, and the Mac may then say that the disk is full, although it is not. XFS and ZFS allow more. The contents of files are not affected. Existing `._` files are kept and stay visible.
- Extra information is lost when files are copied on the server with a tool that leaves out extended attributes. Use `cp -a` or `rsync -aX`.
- A `config.json` with a Time Machine share with a limit does not work with a version from before 0.7, and one with a Time Machine share without a limit does not work with a version from before 0.8 (see [Back to an older version](docs/time-machine.md#back-to-an-older-version)).
- A `config.json` with a share in another storage than `shares` does not work with a version from before 0.8: the container then stops.
- `./config` is owned by user ID 64000 and group `PGID`, and others have no access, so use `sudo` to edit it. It also has `admin.json` (the admin password's hash) and `session.key`, which only user ID 64000 can read. `config.json` is the source of truth, and it is read when the container starts: run `docker restart sambadrome` after you have edited it by hand. Do not edit `smb.conf`.
- If `config.json` cannot be used, the container stops and says why in `docker logs sambadrome`. The file is not overwritten. With `restart: unless-stopped`, Docker keeps trying to start it until you fix the file.
- The compose examples take away all of root's privileges except the few that are listed there, each with its reason (see [docs/security.md](docs/security.md#the-containers-privileges)). A `compose.yaml` from before keeps working. To get the same protection, copy `cap_drop`, `cap_add` and `security_opt` from the example and run `docker compose up -d`.
- Stopping the container takes 1 to 3 seconds, and the exit code is then 0. Exit code 137 means that Docker killed it before it was done. If that happens on your server, give it more time with `stop_grace_period: 10s` in `compose.yaml`.
- `docker ps` shows `healthy` when both Samba and the web UI answer, and `unhealthy` after three failed checks in a row, 30 seconds apart. `docker inspect -f '{{json .State.Health}}' sambadrome` shows which of them did not answer. Docker does not restart an unhealthy container by itself. The check says that the web UI answers, not that a login works.
- When Sambadrome replaces another Samba server on the same address, Windows may still have the old login saved and be refused with "Access is denied". `cmdkey /list` shows the saved logins, and `cmdkey /delete:<server>` deletes the one for the server, with the address or name that you connect to. Windows then asks for the new login.
- Back up `./config` and `./samba-state` together. Passwords are only in `./samba-state`, never in `config.json`. For the files, see [Backing up some of them](#backing-up-some-of-them).

### Versions of SMB

The server accepts SMB 2.0.2 and newer, for all shares. SMB 1 is never accepted, and there is no setting for it. A client uses the newest version that both sides know, so newer clients are not affected by the older ones. SMB 2.0.2 and 2.1 cannot encrypt.

## Moving from dockurr/samba

1. Stop the old container.
2. Move its data folder (the one that was mounted at `/shared` or `/storage`) to `shares/<name>` in Sambadrome's folder. If `PUID` and `PGID` in `compose.yaml` are not the owner of the files, change the owner with `sudo chown -R <PUID>:<PGID> shares/<name>`.
3. Start Sambadrome. Create the same user with the same password, a share with the same name and `<name>` as its folder, and give the user access.
4. Clients connect to `\\<server>\<share>` as before, with the same login.

## Documentation

- [VISION.md](VISION.md): goals, architecture and data model.
- [docs/time-machine.md](docs/time-machine.md): back up a Mac with Time Machine.
- [docs/epics](docs/epics/README.md): the plan, split into epics.
- [docs/security.md](docs/security.md): what Sambadrome protects and against whom, what it expects of the host and the network, and the risks that remain.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): third-party software in the image.

## Development

Requires Node.js with the major version in `.nvmrc` (for example `nvm use`) and Docker with Buildx.

```sh
npm ci                      # install dependencies
npm run lint                # Biome lint and format check
npm run format              # fix formatting
npm run typecheck           # TypeScript type check
npm test                    # unit tests
npm run check:pages         # every page in Chrome or Edge: width, contrast, forms without JavaScript
sh test/shellcheck.sh       # ShellCheck on every shell script (needs Docker)
npm run test:integration    # integration tests against sambadrome:dev (build it first), or the image in SAMBADROME_IMAGE
```

### Building the image

```sh
docker build -t sambadrome:dev .
sh test/smoke-test.sh sambadrome:dev
```

To build and test each architecture, as CI does:

```sh
docker buildx build --platform linux/amd64 --load -t sambadrome:amd64 .
sh test/smoke-test.sh sambadrome:amd64 linux/amd64

docker buildx build --platform linux/arm64 --load -t sambadrome:arm64 .
sh test/smoke-test.sh sambadrome:arm64 linux/arm64
```

Running the arm64 image on an amd64 machine needs QEMU (included in Docker Desktop).

### Node.js version

The image uses Node.js from Alpine's `nodejs` package in the pinned base image (`alpine:3.25`, Node 26). `.nvmrc` and `engines` in `package.json` follow that major. Dependabot opens a pull request when there is a new Alpine release. If that has a new Node major, CI fails until `.nvmrc` and `engines` in `package.json` have the same major, which the unit tests and the smoke test check. Change them in that pull request, together with `@types/node`, which no test checks.

### Continuous integration

`.github/workflows/ci.yml` runs on every pull request and push. It runs lint, type check, unit tests, the pages in a browser, ShellCheck on the shell scripts and `npm audit` of the production dependencies. It builds the image once for both architectures, scans it (amd64) with [Grype](https://github.com/anchore/grype), smoke-tests both architectures and runs the integration tests on amd64. The build upgrades the packages of the base image, so it gets the fixes that Alpine has for them. CI fails on high and critical vulnerabilities that have a fix (`npm audit` also fails on those without one). An exception for the image scan goes in `.grype.yaml`, with a reason.

When everything has passed on `main`, that same image is published as `ghcr.io/hendrikwhansen/sambadrome:edge` and `:sha-<commit>`. `edge` is not for production use. Only the job that publishes can write to the registry, and no npm package and no scanner runs in it. The GitHub Actions are pinned by commit.

Every published image has signed attestations: where it was built, from which commit, and what is in it (an SBOM for each architecture). A version is the same image with more tags, so they apply to it too. Versions before 1.0.0 have none. To check an image, with the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify oci://ghcr.io/hendrikwhansen/sambadrome:1 --repo hendrikwhansen/sambadrome
```

Add `--predicate-type https://spdx.dev/Document/v2.3` to check the SBOMs instead.

`.github/workflows/release.yml` publishes a version when a git tag `vX.Y.Z` is pushed. Wait until CI has passed on the commit on `main`, then tag that commit:

```sh
git tag v1.2.3 <commit>
git push origin v1.2.3
```

The image that CI tested and published as `:sha-<commit>` then also gets the tags `:1.2.3`, `:1.2`, `:1` and `:latest`, and the version gets a GitHub Release with the commits and the packages that changed. The last three tags never move back to an older version. A version before 1.0.0 only gets its own tag, and no GitHub Release. Nothing is built again. If the commit has no such image, the workflow fails and publishes nothing. Only the last commit of a push to `main` gets one.

If the release fails, for example because CI was still running, run the failed jobs again on GitHub, or start the workflow by hand with the tag and without "dry run". Steps that are done already do no harm. With "dry run" (the default when it is started by hand) it only checks, and prints the notes.

`.github/workflows/update.yml` runs every day. It updates the packages in the image: Alpine packages at once, and npm packages within their major version when the new version is at least 7 days old. If the packages are the same as in the newest release, it stops. Otherwise it commits the update to a branch, runs all of `ci.yml` on it, and only when everything passes does it move `main` and release the next patch version. So `main` must always be ready to be released: larger work is done on a branch. An npm version that was taken by hand before it is 7 days old is kept. If npm cannot update the others because of it, they wait until it is old enough, and only the Alpine packages are updated.

Every day it also scans the newest release, and the run fails when that has a high or critical vulnerability with a fix. A vulnerability that the newest release already has does not hold back an update, but a new one does. When a run fails, GitHub sends an e-mail and nothing has to be cleaned up: the next run starts from `main` again. A version tag from 1.0.0 without a GitHub Release is a release that stopped halfway. The next daily run finishes it, and releases nothing else until that has worked. If the tag was a mistake, delete it. Started by hand, the workflow is a dry run unless you choose otherwise: it does everything, but leaves `main` and the versions alone.

Once a month, Dependabot opens pull requests for what the daily update leaves to a person: each new major version of an npm package in the image, a new Alpine version, the GitHub Actions together, and the development tools together. Once merged, a change to the image comes out with the next daily update.

## License

MIT, see [LICENSE](LICENSE). The image contains third-party software under its own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

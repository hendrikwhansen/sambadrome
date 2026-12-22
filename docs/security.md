# Security

This document is for anyone who wants to use Sambadrome and know which risks remain: what in the container runs as root, and what has been reviewed and accepted as it is. How to report a vulnerability will be described in `SECURITY.md`, which comes with the first release.

## What runs as root

The web UI and the command line run as the user `webui`, without root. s6-overlay, from Alpine's package, runs as root and starts and watches the services. These are the parts of Sambadrome that run as root:

| Script or service | What it does | Who can start it |
|---|---|---|
| `/usr/local/bin/smbctl` | Creates and deletes accounts, sets Samba passwords, writes `smb.conf`, creates folders under `/shares`, disconnects clients and reads Samba's status. | `webui`, through the service `smbctl`. Root in the container. |
| Service `smbctl` | Listens on a Unix socket and starts `smbctl` as root for the user ID 64000. It starts no other program. | The container, at start. |
| `init-samba` | Prepares the container before Samba starts: the user `shareowner`, the owners and permissions of the volumes and the network settings. | The container, at start. |
| `stage2-hook` | Adds the discovery services that `DISCOVERY` asks for. | The container, at start. |
| `healthcheck` | Asks `smbd` and the web UI whether they answer. | Docker, every 30 seconds. |
| Service `smbd` | Runs Samba, which serves each client as `shareowner`. | The container, at start. |
| Service `webui` | Starts the web UI and drops root before any of its code runs. | The container, at start. |
| Service `wsdd` (only with discovery) | Announces the server to Windows. Drops root before `wsdd` runs. | The container, at start. |
| Service `avahi` (only with discovery) | Announces the server with mDNS. `avahi-daemon` drops root by itself. | The container, at start. |
| `sambadrome` and `reset-admin` | The command line tool. Drops root before any of its code runs. | Whoever can run `docker exec`. |

The environment variables of these scripts come from whoever starts the container. That person has root on the host anyway.

## Accepted risks

### A web process that has been taken over

Sambadrome assumes that someone may find a way to take over the web process. That must not give them root in the container, accounts that Sambadrome did not create, folders outside `/shares` or settings in `smb.conf` that Sambadrome does not write. What it does give them is listed here.

**It can use everything `smbctl` offers.** It can create users, give them access to every share, change passwords, delete users, disconnect clients and create folders under `/shares`. This is accepted: it is what the web UI does.

**It reaches the files and the configuration without `smbctl`.**

- It can read every file in the shares that others may read. That includes what SMB users save, because Samba creates files with the mode 0664 and folders with 0775.
- It owns `/data/config`. It can read and replace `admin.json` and `session.key`, change `config.json`, and change everything else there, including the audit log, which it can also delete. The audit log is therefore no proof against someone who has taken over the web UI.
- It sees every password that is typed into the web UI.

This is accepted: it could give itself access to every share anyway, it must write its own configuration, and it must receive passwords to pass them on. Stricter permissions on the files would also keep other programs on the host from reading them.

**It can block the web UI and the command line.** Only 40 calls to `smbctl` can run at the same time, and a call can be kept waiting or be given a very long list of users. That blocks the web UI and the command line, or uses much memory. Samba keeps running, and Docker can limit the memory of the container.

**It decides what the health check reads.** The health check runs as root and asks the web UI for a file. A web process that has been taken over can answer with anything, also a redirect to another address, which the check follows. Nothing of the answer is kept or run. This is accepted: the web process can make such requests itself, and only a fault in the program that reads the answer (BusyBox `wget`) would give it more.

### A link that is put into a share folder on the host

Samba only gets a share whose folder is really inside `/shares`. This is checked when the configuration is applied: at every start and every change. If someone on the host later replaces a share folder, or a folder above it, with a link, Samba follows it. SMB users cannot do this: Samba refuses them to create links, also with the SMB3 unix extensions. It takes write access to the folder on the host, and is accepted because whoever has that can change the files anyway.

### Two direct calls to smbctl at the same time

The web UI and the command line take turns, but `smbctl` has no lock of its own. Someone who calls it directly, past both of them, can make two changes disturb each other, so that accounts or `smb.conf` are not as `config.json` says. The next start puts that right. This is accepted: only root in the container and the web process can call `smbctl`.

### Values that only a direct call to smbctl accepts

The web UI and the command line are stricter than `smbctl`. A direct call can set a password that is not valid UTF-8, which only makes a password that nobody can type. It can also write a share comment that is longer than 128 characters or holds a Unicode line separator. Such a comment stays on one line, and Samba does not read it as a line break. This is accepted: nothing is gained by it.

### PUID and PGID that belong to another account

`PUID` and `PGID` may be the ID of an account or a group that comes with Alpine or its packages, for example 101, which `wsdd` uses. Only Sambadrome's own IDs are refused, because an ID such as the group 100 is common on hosts and must work.

A program that runs with such an ID gets more than it needs. It can already read the files in the shares that others may read. With the user ID it could also write in the shares. With the group ID it could also write there, and read `config.json` and the audit log, but never `admin.json` or `session.key`. The other way round, `shareowner` gets the rights of the group, for example to read the list of accounts with the group `shadow`, which holds no password hashes here. This is accepted: it takes a fault in that program first. Choose IDs that are your own to avoid it.

### Folder names with several spaces in a row

Samba reads several spaces in a row in `smb.conf` as one. A share for the folder `My  Files` (two spaces) therefore shows the folder `My Files` (one space), and the two can hold different things. Someone who creates such a share can give its users access to other files than intended. The folder is still inside `/shares`, unless a link was put there on the host (see above). Until this is changed, do not use folder names with two spaces in a row.

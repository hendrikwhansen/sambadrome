# 12 Multiple storage roots — task overview

Source: `docs/epics/12-storage-roots.md`
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [12.1](12.1-find-the-storages.md) | Find the storages at startup | – | `init-samba` finds the storages from the mounts, stops on an invalid name or an overlap, and writes the names to a file that only root can change. |
| [12.2](12.2-smbctl-with-storages.md) | smbctl works with every storage | 12.1 | `apply`, `share-mkdir`, `share-setaside` and `share-purge` accept folders in the storages in the file, and nothing else. |
| [12.3](12.3-storage-in-config.md) | The field storage in config.json and smb.conf | 12.2 | A share can name its storage, and shares in a storage that is gone are left out of `smb.conf` with a warning in the log. |
| [12.4](12.4-service-and-cli.md) | Storages on the command line | 12.3 | `share add --storage`, required with several, and `storage list`, `share list` and `status`. |
| [12.5](12.5-disk-not-mounted.md) | A disk that is not mounted on the host | 12.4 | When none of a storage's share folders exist: say so, and refuse new shares there. |
| [12.6](12.6-choose-storage-in-web-ui.md) | Choose a storage in the web UI | 12.4, 12.5 | The choice on the form for a new share, and the reason when no storage can take one. |
| [12.7](12.7-dashboard-and-unavailable-shares.md) | Show storages and unavailable shares | 12.6 | The free space on the dashboard, and why a storage or a share is not available, there and on the pages for shares. |
| [12.8](12.8-guide-and-documents.md) | Guide and documents | 12.1–12.7 | The README has a section about where files are stored, and all documents match the code. |
| [12.9](12.9-release-v0.8.0.md) | Release v0.8.0 | 12.8 | The run pushes the tag `v0.8.0`, and the published image is pulled anonymously and smoke-tested on both architectures. |

12.1 and 12.2 change what runs as root. 12.2 extends `smbctl`, says so in its commit message, and updates `docs/security.md` in the same change. From 12.1 until 12.3, a container with shares in `config.json` and nothing mounted stops at startup. No release is made in between.

## What was tried while planning

In throwaway containers and a copy of the repository, all removed again:

- How Docker and the kernel show mounts (two disks, a folder inside another, a disk mounted inside a storage, volumes, Windows folders), and what Docker 29 on Linux does when a disk is not mounted. The results are in 12.1, 12.5 and 12.8.
- The code of 12.1 and 12.2, as it is in those tasks: ShellCheck accepts it, every case for names, overlaps, links and `..` gave the result in the tasks, and 308 of the 309 existing integration tests passed. The last one has the text that 12.2 changes.
- A draft of 12.3 and of the functions in 12.4 and 12.5: a storage was moved away and back, all three were moved away, and the folders of all shares in a storage were removed. The unit tests failed only where 12.2 and 12.3 say that they must change.
- A Node process with a question to a disk that never answers: `process.exit()` hangs too, and only `SIGKILL` ends it (12.4).
- The threads of Node in the image: with four such questions waiting, no other file can be read. With `UV_THREADPOOL_SIZE=8`, it works with seven waiting and not with eight. The function `askDisk` in 12.4 was tried with tests like those in the task.

Not tried: the web pages of 12.6 and 12.7, the commands `storage list` and `status` of 12.4, NFS, Btrfs, ZFS, a Mac as the host, and two disks in a real server.

## Decisions

- D1: Before or after v1.0? → Before, as v0.8.
- D2: Are the mounts below `/storage` enough, or also an environment variable? → Only the mounts. (12.1)
- D3: The word and the path: "storage" and `/storage`? → Yes.
- D4: Should a missing root stop the container, or only its shares? → Only its shares. (12.3)
- D5: Should overlapping roots stop the container, or only give a warning? → Stop it. (12.1)
- D6: What about a disk that is mounted below `/shares` today? → Keep it working as now, and describe `/storage` as the better way. (12.1, 12.2, 12.8)
- D7: Should the free space also be shown on the dashboard when there is only one root? → Yes if it is cheap. (12.7)
- D8: How should Sambadrome find out that a disk is not mounted on the host, and what should it do? (Also for `/shares`.) → Refuse new shares. If a storage has shares and none of their folders exist, Sambadrome says in the log, on the dashboard and in `status` that the disk is probably not mounted, and refuses new shares there. If the administrator deleted the folders themselves, those shares must be deleted first. It cannot find out about a storage that has no shares yet. (12.5, 12.6, 12.7)
- D9: What should happen when nothing is mounted at `/shares` or below `/storage`? → Start without storage. The container and the web UI run, but shares are unavailable and none can be created until something is mounted. The log and the dashboard say why. The same as for any other storage that is gone. (12.1, 12.3, 12.7)
- D10: Should the unattended run publish v0.8.0 itself, before the owner has tried it on a Linux server with two disks? → The run publishes it, as with v0.7.0: when everything is on `main` and CI has passed, it pushes the tag `v0.8.0` and tests the published image on both architectures. The owner does the check with two disks afterwards, on a fixed version. (12.9) Changed on 2026-12-24: v0.8.0 also has epic 13, so the release task of epic 13 publishes it, and 12.9 is superseded.

The epic has more decisions, under "Questions to settle when planning".

## Assumptions

Mounts and startup:

- `/shares` also counts as the storage `shares` when only folders **below** it are mounted. A new share must then be in one of them. Another folder is refused, because its files would be lost with the container (today they are, without a word). The free space is that of the mounted folder, or unknown when there are several.
- Something mounted at `/storage` itself, deeper than one level without the level above it, or a file mounted below `/storage`, is not a storage. The log has a warning, and the container starts. Only an invalid name and an overlap stop it.
- A name is invalid when it breaks the rule for share names, is `shares` in any case, or differs from another only in case. Names such as `homes` are allowed.
- Whether `config` or `samba-state` is inside a storage on the host is not checked, as it is not today.
- An overlap that the kernel does not show is not found, for example a mergerfs volume and one of its disks, or two folders of one NFS mount where one is inside the other. The documents say so.
- Storages are only found when the container starts.

Shares:

- `storage` in `config.json` must have the same case as the mount. The command line also accepts another case, and stores the right one. `"storage": "shares"` written by hand means the same as leaving it out.
- With exactly one storage that is mounted, nothing is asked, also when `config.json` has shares in one that is gone. A storage whose disk is probably not mounted still counts as one of several, so that a share does not end up in another without a word.
- D8 is only about a whole storage. If a disk below `/shares` is missing while other shares there have their folders, only the warning for each share says so, as today. A share whose folder is itself a mount point always exists, so that cannot be found out either.
- An error or no answer from a disk never counts as "missing".
- A share in a storage whose disk is probably not mounted can be deleted, but not its files. Such shares stay in `smb.conf`, as today: clients get an error until the folder is there.
- One warning in the log for the storage replaces the warning for each of its shares.
- A share in a storage that is gone can still be edited and given access. It takes effect when the storage is back.
- The storage of a share cannot be changed with a command. The README describes how to move one by hand and keep its access list.
- The audit log is not changed: the storage of a new share is not recorded, as its other values are not.

Command line and web UI:

- `share list` always has the column `STORAGE`, so a script that reads the columns by position must be changed. `storage list` also shows a storage that is gone but used by shares.
- `sambadrome status` only mentions storages when there is a problem, on stderr, and its exit code is still only about `smbd`, except when a disk does not answer (next item).
- A disk gets one second to answer. Until it does, it is asked nothing more, so a disk that hangs keeps only one of Node's threads and does not stop the web UI. There are 8 threads and not more, because each password that is checked uses 32 MB in one of them. Eight storages that all hang would still stop the web UI. A command that asked such a disk prints everything, and then gives the disk 15 more seconds before it ends with exit code 137. A disk that only has to spin up therefore does not change the exit code.
- The choice in the web UI is a group of radio buttons, so that the paths and the free space can be compared at once. With several storages, the field "Folder" has no fixed text in front, as it depends on the choice.
- A storage whose disk is probably not mounted is shown on the form but cannot be chosen. If no storage can take a share, a message replaces the form.
- The container stays `healthy` in all these cases, because Samba and the web UI answer.
- With one storage, the dashboard shows the free space under "Server". With several there is a panel "Storage".

Documents and release:

- The README's examples use the short form of a volume, because one missing disk then does not stop the other shares. The long form with `create_host_path: false` is described as the stricter choice, with its price.
- If the release fails after the tag is pushed, the run stops and reports it. It never moves or deletes the tag. If the push of the tag is denied, as in 11.8, the run stops with the exact commands.
- No task changes `CLAUDE.md`, although the epic lists it: only the owner changes the instructions for the agents. The text is below.

## For the owner

- **Before the run:** commit these task files, so that a worker's commit does not have them mixed in.
- **CLAUDE.md:** change this by hand after 12.8. In "Status", put "09 (ease of use), 11 (Time Machine shares) and 12 (multiple storage roots)" in place of "and 09 (ease of use)" (epic 11 is not mentioned there yet). Add after the sentence about `DISCOVERY` and host networking: "A share can be a Time Machine share with a size limit (`timeMachineGB`), and with mDNS on, Avahi announces the visible ones by name (see `docs/time-machine.md`). The files are in `/shares` and in every folder mounted directly below `/storage`: `init-samba` finds these storages at startup, and a share outside `/shares` names its own in the field `storage`." Then tick the item that names `CLAUDE.md` under "Done when" in the epic.
- **After the release of v0.8.0:** do the check on a Linux server with two disks in the epic, with version 0.8.0, also with one of them not mounted when the container starts.
- **Going back:** a version from before 0.8 does not start as long as `config.json` has a share with `storage`.

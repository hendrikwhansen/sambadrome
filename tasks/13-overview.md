# 13 More flexible shares — task overview

Source: `docs/epics/13-flexible-shares.md`
Context files: `VISION.md`, `CLAUDE.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [13.1](13.1-smb-2-0-2.md) | Accept SMB 2.0.2 | – | `server min protocol = SMB2_02` on all shares, so that older scanners can connect. SMB 1 stays refused. |
| [13.2](13.2-time-machine-without-limit.md) | Time Machine without a limit | – | `config.json`, `smb.conf`, `smbctl`, the lists and the pages know Time Machine without a limit. |
| [13.3](13.3-time-machine-on-and-off.md) | Turn Time Machine on and off on the command line | 13.2 | `--time-machine <GB>\|no-limit\|off` for any share, with the refusals, the notes and what happens to clients. |
| [13.4](13.4-time-machine-web-ui.md) | Time Machine as a setting in the web UI | 13.3 | The checkbox and the optional limit on both forms, with what they mean. |
| [13.5](13.5-backups-on-the-deletion-page.md) | Name the backups when a share is deleted | 13.3 | The page that confirms a deletion says when there are backups in the folder, also with Time Machine off. |
| [13.6](13.6-guide-and-documents.md) | Guide and documents | 13.1, 13.4, 13.5 | The README about a printer or scanner, the guide for Time Machine, and all documents match the code. |
| [13.7](13.7-prepare-release-v0.8.0.md) | Prepare release v0.8.0 | 13.6 | CI has passed, the tested image works on both architectures, and the owner has the exact commands. Nothing is tagged. |
| [13.8](13.8-open-low-findings.md) | Open low findings | 13.6 | The three open low findings of 13.3, 13.4 and 13.6 are fixed before the release. Added after the run, at the owner's request. |
| [13.9](13.9-prepare-release-again.md) | Prepare release v0.8.0 again | 13.8 | The same as 13.7, with the commit of 13.8. Nothing is tagged. |
| [13.10](13.10-older-low-findings.md) | Older open low findings | 13.9 | The 13 low findings that were still open from epics 11 and 12 and tasks 04.10 to 04.12. Added after v0.8.0, at the owner's request. |
| [13.11](13.11-rename-test-in-ci.md) | A test of the refused rename that works in CI | 13.10 | CI failed on a new test of 13.10, because GitHub's kernel allows the rename. |

13.1 and 13.2 change what runs as root: the `[global]` section in `smbctl`, and its check of `smb.conf`. Each says so in its commit message and updates `docs/security.md` in the same change.

The first plan also had anonymous access to a share, in three tasks of its own. The owner took it out before anything was implemented (D15), and the tasks were numbered again.

## What was tried while planning

In throwaway containers from `sambadrome:dev` (Samba 4.23.15, with the capabilities of `compose.example.yaml`), with `smbclient`. All removed again.

With `server min protocol = SMB2_02`, and a user with read/write access to one share:

| Client | The user, that share | The user, another share | Wrong password | No name |
|---|---|---|---|---|
| only 2.0.2 | writes, also with signing demanded | refused | refused | refused |
| offers SMB 1 and 2.0.2, as an old scanner does | connects with 2.0.2 and writes | not tried | not tried | not tried |
| only SMB 1 | refused | not tried | not tried | refused |
| only 2.1, and only 3.1.1 | works | not tried | not tried | not tried |

- `sambadrome status` shows such a client with `SMB2_02`.
- A client that only knows 2.0.2 and demands encryption does not connect.
- What was tried with Time Machine is in the epic, under "Time Machine".
- What was tried with anonymous access is in the epic, under "Why there is no anonymous access".

Not tried: a printer or scanner, a Mac, File Explorer, and the code of the tasks.

## Decisions

- D1: void, see D15. (Which clients count as anonymous.)
- D2: How should the button "Give access" on the page of a share work? → No change. The owner's words (translated): "I can see that this works. The reason the button was missing on the share was that there was only a single user, and it already had access. So it works as it should, remove this point from the epic." Giving access in the web UI is out of scope, also creating a user from a share and links from the page of a user. (The part about a row for anonymous access is void, see D15.)
- D3: void, see D15. (Confirming anonymous read/write access.)
- D4: void, see D15. (The command for anonymous access.)
- D5: May a share have Time Machine on without a size limit? → Yes, the limit is optional. The form says that backups can fill the disk without one, and recommends a limit for a share that is only for backups, or one set on the Mac. (13.2, 13.4)
- D6: How is Time Machine turned on without a limit, and turned off, on the command line? → One option: `--time-machine <GB>`, `--time-machine no-limit` and `--time-machine off`. (13.3)
- D7: How does `config.json` say that Time Machine is on without a limit? → `"timeMachine": true` is written only when there is no limit. `timeMachineGB` alone still means on with a limit. (13.2)
- D8: May the folder of a Time Machine share also be the folder of another share, or be inside or above it? → No, it is refused as today, for any other share. The owner's words (translated): "No, Time Machine is a feature on shares. That removes the need for 2 shares to point to the same folder." Time Machine can therefore not be turned on for a share whose folder overlaps with another share's. (13.2, 13.3, 13.4)
- D9: void, see D15. (Overlaps with a share that is open to anonymous clients.)
- D10: What happens to connected clients when Time Machine is turned on or off? → Turning it on disconnects nobody, and a note says that it applies when they reconnect. Turning it off closes all connections to the share, and the page says first that a running backup is interrupted. (13.3, 13.4)
- D11: Who publishes the version? → The owner pushes the tag. The run waits for CI, checks the tested image on both architectures and leaves the owner the exact commands. The version is v0.8.0, see D14. (13.7)
- D12: Is the SMB 1 part still wanted, now that the owner's scanner turns out to support SMB 2.0.2? → No, take it out. SMB 1 stays refused everywhere. No flag, no setting on the share, no field `smb1` and no groups in `/etc/group`. The epic has it under "Out of scope". (13.1)
- D13: Should the server accept SMB 2.0.2 on all shares, without a flag (`server min protocol = SMB2_02`)? → Yes. It was first to be part of the task about anonymous access. After D15 it is a small task of its own, and the first one. (13.1)
- D14: Which version? → v0.8.0, together with epic 12 and tasks 04.10 to 04.12, and not v0.9.0. The owner's words (translated): "It must all go into 0.8.0." v0.8.0 is not tagged or published, and `tasks/12.9-release-v0.8.0.md` is superseded. "An older version" is therefore one from before 0.8. (13.7)
- D15: Is there a need for anonymous access to a share at all? → No, take it out of the epic. The owner does not need it, the owner's scanner can send a user name and password, and Windows 11 refuses it by default. "No guest access" stays in `VISION.md` and `docs/security.md`. D1, D3, D4 and D9 are void, and so is the part of D2 about the row for it. What was found is in the epic, under "Why there is no anonymous access". (13.1, 13.6)

The epic has the same decisions under "Questions to settle when planning".

## Technical answers

The epic refers to this section for its technical questions. The answers follow from the decisions, from what was tried, and from the code.

### SMB 2.0.2

- `server min protocol = SMB2_02`, for all shares and without a setting (D13). SMB 1 is refused on all shares (D12).
- It is one line in each of the three copies of `[global]`: `src/samba/smb-conf.ts`, `rootfs/etc/samba/smb.conf` and `smbctl`. `smbctl` compares the whole section, so it refuses every other value, also `NT1`.
- An installation from before gets the same `smb.conf` as before, except for this line. The file is written again from `config.json` at every start.
- It is Samba's default, so `testparm -s` leaves the line out. Look in `smb.conf` itself, or use `testparm -sv`.
- 2.0.2 signs in the same way as 2.1 (HMAC-SHA256), and neither can encrypt. Newer clients still use the newest version that both sides know. This is from the protocol. Only that a 2.0.2 client can sign and cannot encrypt was tried.
- A device logs in with a user of its own, such as `scanner`, with access to only its share.

### Time Machine

- **`config.json`:** `timeMachine` is only ever `true`, and only without a limit (D7). `timeMachine` together with `timeMachineGB` is refused, and so is `false`, so that every state is written in one way.
- **Refused together:** Time Machine with `readOnly`, or with a folder that overlaps with any other share's (D8).
- **`smb.conf` without a limit:** only `fruit:time machine = yes`. `smbctl` still refuses a limit without it.
- **The command line:** `--time-machine` takes a whole number of GB, `no-limit` or `off` (D6). `share add --time-machine off` is the same as leaving it out. A word typed in the web UI's field for the limit is an error. The combination after the change is what counts: `share edit X --time-machine off --read-only` works in one command.
- **Turning it on** is refused, with nothing changed, for a share that stays read-only or overlaps with another share. The message names the reason, and for an overlap also the other share. In the web UI it is shown at the checkbox.
- **Clients (D10):** turning it on, and adding, changing or removing the limit, disconnects nobody, with a note that it applies when they reconnect. Turning it off closes all connections to the share. The edit page says before "Save" that a running backup is then interrupted, and the help text of `share edit` says the same.
- **Warnings:** the ones about other files, free space and uncounted backups are for shares with a limit, also when a limit is added later. Without a limit there are none.
- **The form (D5)** says that backups can fill the disk without a limit, and recommends one for a share that is only for backups, or one set on the Mac.
- **mDNS** follows by itself, because `smbctl apply` announces what is in `smb.conf`. Files are never changed.

### Going back to an older version

- "Older" means from before 0.8 (D14). Such a version refuses a `config.json` with `timeMachine`, and also with `storage` from epic 12. `timeMachineGB` still needs 0.7.
- Before going back, give each Time Machine share without a limit a limit, or turn it off. The share does not have to be deleted for this.
- SMB 2.0.2 changes nothing in `config.json`. An older version refuses such devices again.

## Assumptions

SMB 2.0.2:

- The log does not say when a client was refused for its version of SMB, as Samba says nothing useful about it. The README tells what to check.
- There is no warning in the web UI or in the status about a client that uses 2.0.2. The status shows the version, as for every client.

Time Machine:

- The column `TIME MACHINE` in `share list` says `no limit` when there is none.
- Turning it on and off stays under `share.add` and `share.edit` in the audit log, as the values of other settings are not logged either.
- In the web UI, the checkbox with an empty limit means no limit. That is an error today.
- After it is turned on for an existing share, there is a note when nobody has read/write access, and the page of the share says so for as long as it is true.
- Only the page that confirms a deletion says that there are backups in the folder. `share del` asks no question, so there is no place to say it before.
- When it cannot be found out whether there are backups, the deletion page says nothing about them. A disk that never answers can still keep that page waiting, as today: the check of whether the files can be deleted has no time limit, and this epic does not change it.
- The guide says to keep Time Machine on a share of its own when programs on the server use the same files. This is known from Samba's source, and was not tried.

Documents and release:

- 13.4 and 13.5 change the mockups themselves, and 13.2 adds a tag to them. The run cannot wait for them to be approved, so the owner sees the new parts afterwards.
- The README keeps `0.7.1` in "Using a fixed version" until 0.8.0 is published.
- 13.7 releases the commit of 13.6 (superseded: 13.9 releases the commit of 13.8). If CI fails there for another reason than a passing network error, the run stops and reports it.
- No task changes the text of epic 13, only the ticks under "Done when". 13.3 adds notes to epic 11 at the decisions that epic 13 replaces, and leaves its text as it is. No task changes `CLAUDE.md`: only the owner changes the instructions for the agents. The text is below.

## For the owner

- **Before the run:** commit `VISION.md`, `docs/epics/10-v1-release.md`, `docs/epics/README.md`, `docs/epics/13-flexible-shares.md` and these task files, so that a worker's commit does not have them mixed in.
- **Try the scanner early:** when 13.1 is on `main` and CI has passed, the image `edge` accepts SMB 2.0.2. `edge` also has epic 12 and everything else that is on `main`. A server that goes from 0.7.1 to `edge` can go back as long as no share uses `storage` or `timeMachine` in `config.json`.
- **After 13.9:** push the tag, on the commit of 13.8, with the commands under "Task 13.9" in `tasks/owner-notes.md`, check the published image as described there, and then change `0.7.1` to `0.8.0` in the README. A published version is public at once and cannot be changed.
- **Checks by hand**, with version 0.8.0: the two in epic 13 (a printer or scanner that only knows SMB 2.0.2, and a Mac and Windows on one share), and the check with two disks in epic 12.
- **The design:** look at the new parts of the web UI against `docs/design/mockups.html`: the tag "Time Machine" in the list of shares, the row "Backup" and the deletion page.
- **CLAUDE.md:** change this by hand after 13.6. The text for epics 11 and 12 in `tasks/12-overview.md` is not in the file yet, so add it first. Then add epic 13 to the list in "Status": "13 (more flexible shares)". Where that text says that a share can be a Time Machine share with a size limit, write instead: "Time Machine can be turned on and off for any share, with or without a size limit (`timeMachineGB`, or `timeMachine` without one)". Add after it: "The server accepts SMB 2.0.2 and newer, and never SMB 1. Every client logs in with a user name and a password: there is no anonymous access."
- **Going back:** a version from before 0.8 does not start as long as `config.json` has `storage` or `timeMachine`.

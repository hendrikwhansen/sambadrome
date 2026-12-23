# 11 Time Machine shares — task overview

Source: `docs/epics/11-time-machine.md`
Context files: `VISION.md`, `CLAUDE.md`, `docs/epics/README.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [11.1](11.1-mac-settings.md) | Settings for Macs on every share | – | `[global]` has Samba's four settings for Macs in all three copies, and existing files, also `._` files, stay unchanged and usable. |
| [11.2](11.2-config-and-smb-conf.md) | Time Machine shares in config.json and smb.conf | 11.1 | The field `timeMachineGB`, its rules, the two lines in `smb.conf`, and `smbctl apply` that accepts exactly those. |
| [11.3](11.3-service-and-cli.md) | Time Machine shares on the command line | 11.2 | `share add` and `share edit` with `--time-machine <GB>`, the limit in `share list`, and tests with a made-up backup. |
| [11.4](11.4-folder-and-space-warnings.md) | Warn when the limit cannot do its job | 11.3 | Warnings about too little space, other files in the folder, and a backup that Samba does not count. |
| [11.5](11.5-web-ui.md) | Time Machine shares in the web UI | 11.3, 11.4 | The checkbox and the limit on the forms, and both in the list and on the page of the share. |
| [11.6](11.6-announce-with-mdns.md) | Announce Time Machine shares | 11.3, 11.4 | `smbctl apply` writes Avahi's file for the visible Time Machine shares, and a failure is only a warning. |
| [11.7](11.7-guide-and-documents.md) | Guide and documents | 11.1–11.6 | `docs/time-machine.md`, and the README, VISION.md, `docs/security.md` and the epic match the code. |
| [11.8](11.8-release-v0.7.0.md) | Release v0.7.0 | 11.7, 11.9 | The run pushes the tag `v0.7.0`, and the published image is pulled anonymously and smoke-tested on both architectures. |
| [11.9](11.9-open-low-findings.md) | Open low findings | 11.7 | The three open low findings of 11.4 and 11.6 are fixed before the release. Added by the orchestrator after the run, at the owner's request. |
| [11.10](11.10-changes-within-a-second.md) | Announce two changes within the same second | 11.9 | Avahi announces the last of several quick changes. Added after v0.7.0, at the owner's request. |

11.1, 11.2 and 11.6 change what `smbctl` does or accepts as root. Each says so in its commit message and updates `docs/security.md` in the same change. 11.6 extends a test that 11.4 changes. It does not need 11.5, but 11.4, 11.5 and 11.6 all change `src/samba/shares.ts` and `src/samba/notices.ts`, so they are done one at a time.

## What was tried while planning

In throwaway containers with version 0.6.0 of the image and changed copies of its files, with `smbclient` and without a Mac:

- The rules for `smb.conf` in `smbctl` (11.1, 11.2) refused every invalid limit in 11.2 and accepted 1 GB to 1,000,000 GB. The functions for Avahi's file (11.6) announced the right shares to another container, and a failure gave the warning and exit code 0. ShellCheck accepts all of it.
- With the four lines of 11.1, the existing tests passed after the change of the last `[global]` line in three test files.
- Samba reported 500 GB for a limit of 500 GB, and 490 GB free after 10 bands of 1 GB.
- `._` files were listed, read and unchanged. Renaming a file also renames its `._` file.
- The code that looks into the folder (11.4) gave the results in that task's table on Windows and Linux.

Not tried: the web pages of 11.5, the TypeScript of 11.2, 11.3 and 11.6 as a whole, and anything with a real Mac.

## Decisions

- D1: Which settings for Macs should every share get, besides `vfs objects = fruit streams_xattr` and `fruit:veto_appledouble = no`? → Two more: `fruit:metadata = stream` and `fruit:nfs_aces = no`. The wiki's settings that delete or empty `._` files are left out. (11.1)
- D2: Should the settings for Macs still be on for all shares, always, although they limit a file's extra information to about 4 KB on ext4? → Always on. The README explains the limit, and copying such a file is added to the check with a real Mac. (11.1, 11.7)
- D3: Samba only counts backups in `.sparsebundle` folders, not `.backupbundle`. What should Sambadrome do? → Warn on the share's page: the page of a Time Machine share shows a warning when it finds a backup that Samba does not count. The guide explains it, and the check with a real Mac looks at the name. (11.4, 11.7)
- D4: When the limit of a share that already has backups is changed, should the warning about free space take those backups into account? → Count the backups: warn only when the limit is larger than the free space plus what the backups already use, counted as Samba does. (11.4)
- D5: What should happen when a new Time Machine share is created on a folder that already has files other than backups? → Warn: the share is created, and a warning says that there are other files, which do not count towards the limit. A folder with only earlier backups gives no warning. (11.4)
- D6: How should Time Machine be chosen on the form for a new share? → Checkbox, then limit: a checkbox "Time Machine" in a row of its own, and the field for the limit in GB appears below it when it is checked. It works without JavaScript. (11.5)
- D7: Should the unattended run publish v0.7.0 itself? → The run publishes it: when the other tasks are on `main` and CI has passed, the run pushes the tag `v0.7.0`, pulls the image without logging in and smoke-tests it on both architectures. (11.8)

The epic has more decisions, under "Questions to settle when planning".

## Assumptions

Data and limits:

- The field is `timeMachineGB`, a whole number from 1 to 1,000,000. It is left out for other shares, and `version` stays 1. The upper end only stops typing mistakes and can be raised later.
- Folders are compared part by part, upper and lower case are different, and several spaces in a row count as one, as Samba reads them. Links made on the host are not followed.
- `smbctl` does not check the folder rule or read-only again: they protect the backup, not root. `docs/security.md` says so.

Behaviour:

- Access works as on other shares. The list "Access" on the page of a Time Machine share starts on Read/write.
- The warnings about space and other files come once, after the change. The one about a backup that is not counted is only on the page of the share, for as long as it is true.
- The free space is what programs without root can use, and each share is judged on its own. If the folder or the free space cannot be read, there is no warning, and a change is never refused for that.
- "Other files" are everything directly in the folder except folders that end in `.sparsebundle` or `.backupbundle` in any case, names that start with a dot, and `lost+found`.
- A backup without band files gives no warning, because a Mac may be just creating it. At most 64 KB of an `Info.plist` is read, and links are not followed.
- The note about a changed limit comes only when the limit has changed. Deleting a Time Machine share closes its connections at once, also during a backup, as for other shares.
- The audit log is not changed: `share.add` and `share.edit`, without the values.

Command line and web UI:

- One option, `--time-machine <GB>`, for both commands. `share edit` refuses it for an ordinary share.
- In the web UI, a limit without the check mark is ignored, because the field is hidden then. The check mark without a limit is an error on the field. "Time Machine" with "Read-only" is an error at "Read-only", and the edit page of a Time Machine share does not show "Read-only".
- A browser without `:has()` always shows the field for the limit.
- `docs/design/mockups.html` gets the new fields.

Announcing:

- `smbctl apply` writes Avahi's file whether discovery is on or not. Without Avahi nobody reads it.
- A visible Time Machine share is announced also when nobody has access to it yet. Nothing else is announced, such as a Mac model for the icon.

Documents and release:

- The guide is `docs/time-machine.md`, because the README is already long.
- `release.yml` is used as it is, and the commit of 11.7 is released. If the release fails after the tag is pushed, the run stops and reports it. It never moves or deletes the tag.
- No task changes CLAUDE.md, although the epic asks for it: only the owner changes the instructions for the agents. The text is below.

## For the owner

- **Before the run:** commit the changes that are already in the working tree (`VISION.md`, epics 06, 10 and 11, and `docs/epics/README.md`) together with these task files. The tasks build on them, and a worker's commit should not have them mixed in.
- **CLAUDE.md:** change this by hand after 11.6. In "Status", put "09 (ease of use) and 11 (Time Machine shares)" in place of "and 09 (ease of use)", and add after the sentence about `DISCOVERY` and host networking: "A share can be a Time Machine share with a size limit (`timeMachineGB`), and with mDNS on, Avahi announces the visible ones by name (see `docs/time-machine.md`)." Then tick the item about the guide and the documents under "Done when" in the epic.
- **After 11.8:** do the check with a real Mac in the epic, with version 0.7.0. If it shows a problem with the settings for Macs in ordinary shares, you decide again, as the epic says. A version from before 0.7 does not start as long as `config.json` has a Time Machine share.

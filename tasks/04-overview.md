# 04 User and share management — task overview

Source: `docs/epics/04-user-and-share-management.md`
Context files: `VISION.md`, `CLAUDE.md`, `tasks/02-overview.md`, `tasks/03-overview.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [04.1](04.1-config-revision.md) | Revision number in the configuration | – | `config.json` gets a number that goes up with every change, and the service layer refuses a change based on an old one. |
| [04.2](04.2-service-layer-in-web-ui.md) | Service layer and messages in the web UI | – | The web process uses the same service layer as the CLI, and shows its warnings and notes on the next page. |
| [04.3](04.3-user-list-and-create.md) | List and create users | 04.1, 04.2 | `/users` lists the users and has a form to create one (D2, D3), with the handling of errors and old forms that every form uses. |
| [04.4](04.4-user-page.md) | Change and delete a user | 04.3 | A page per user: password, disable, enable, shares, and delete with a confirmation page (D3, D4). |
| [04.5](04.5-share-list-and-create.md) | List and create shares | 04.3 | `/shares` lists the shares and has a form to create one, with a warning about the owner of an existing folder (D2, D3). |
| [04.6](04.6-share-page.md) | Change and delete a share | 04.4, 04.5 | A page per share: details, who has access, edit, and delete with a confirmation page that says the files are kept (D1, D3, D4). |
| [04.7](04.7-share-access.md) | Access per share with htmx | 04.6 | Access is given, switched and removed one user at a time, without loading the page again (D5). |
| [04.8](04.8-end-to-end-and-docs.md) | End-to-end tests and documentation | 04.7 | The epic is tested over HTTP and with `smbclient` against the container, and the documents are up to date. |
| [04.10](04.10-delete-files-of-a-share.md) | Delete a share's files, in smbctl and on the command line | 11.10 | `share del --delete-files` deletes the folder too. Added after v0.7.1, at the owner's request. |
| [04.11](04.11-delete-files-in-web-ui.md) | Delete a share's files in the web UI | 04.10 | A checkbox on the confirmation page, off by default. |
| [04.12](04.12-delete-files-by-default.md) | Delete a share's files by default in the web UI | 04.11 | The checkbox is on from the start. The command line still keeps the files. |

## Decisions

- D1: Should deleting a share be able to delete its data? → No. Deleting a share never deletes its data in v1. That is always done by hand.
- D2: What happens to the pages `/users` and `/shares`? → They are placeholders today and must be replaced.
- D3: Should each share and each user have a page of its own, or should everything be done on the two list pages? → List plus own pages. `/shares` and `/users` show a list and a "New" button. Each name opens a page with its details, actions and, for a share, the access list.
- D4: How should the administrator confirm that a share or a user is deleted? → Confirmation page. It says what happens (which shares the user loses access to, or which folder is kept), with a button to delete and a link to go back. It works without JavaScript. The name does not have to be typed.
- D5: Should each change to a share's access list take effect at once, or should several be collected and saved together? → One user at a time. Each user has a button to switch between "read" and "read/write" and a button to remove; below is a form to add a user. Each click takes effect at once, without reloading the page, using the same service functions as the CLI.

## Assumptions

Revision and old forms:

- Any change to `config.json` makes every open form old, also a form about another user or share, and a form for a new one.
- `version` stays 1, and a file without `revision` counts as revision 0. No image has been released.
- A change that is undone gets a new revision. The content is as before, but the number is higher.
- A new SMB password does not change the revision, because it is not in `config.json`. Its form still sends the revision, and is refused when it is old.
- The CLI does not check the revision. It always works on the newest configuration.
- A form opened before `config.json` was edited by hand is not refused, unless the number was raised too.

Users:

- The status is only enabled or disabled. That a user has no Samba password is not shown, because `smbctl` cannot report it. Enabling such a user shows the error from `smbctl`.
- The rules for a password are the service layer's: fewer than 8 characters is accepted with a warning. It is typed twice, and the fields are empty when the form is shown again.
- The page of a user lists the user's shares with links. Access is only changed on the page of the share.
- Disabling a user, making a share read-only and removing access have no confirmation.
- After a user has been created, the list is shown.

Shares:

- An empty folder field gives the folder the name of the share.
- A new share has no users. Its page opens and says so.
- The number of users includes disabled users, who are marked in the access list.
- When a share is read-only, the users keep their levels, and the page says that nobody can write.
- Name and folder are shown but cannot be changed (decided in epic 02).

Pages:

- Everything works without JavaScript. Only the access list uses htmx.
- A double click on a form without htmx can show the message about an old form, although the first click worked.
- Messages are at the top. In the access list, the page scrolls up to an error, a warning or a note, and otherwise stays where it is.
- Keyboard focus is lost when the user it was on is removed from the access list.
- Errors from `smbctl` and `testparm` are shown word for word, after "The change was not made." Plainer texts belong to epic 05.
- Every change writes one line to the container's log, never a password. The audit log is epic 05.
- No new dependencies, and no change to `smbctl` or the sudoers rule.

## Not verifiable during the run

- Using a share from a Windows client. The owner does it by hand.
- htmx in a real browser. The automated tests send the headers that htmx sends, but run no JavaScript. The access list was tried by hand in one browser during planning, with a fake `smbctl`.
- How the pages look on a phone and in the owner's own browsers.
- CI on GitHub, because the repository has no remote. The image was only built for amd64 during planning.

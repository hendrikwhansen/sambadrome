---
id: "04"
title: User and share management
milestone: v0.2
depends_on: ["02", "03"]
status: planned
---

# 04 User and share management

## Goal

Let the administrator manage everything in the browser: users, shares and who has access to what. This is the core of the product. After this epic, the success criterion from VISION.md is met: a new share and a new user can be created and used from Windows in under a minute, without touching a terminal.

## Scope

- **Users page:**
  - List users with their status.
  - Create a user with a password, entered twice.
  - Change password, disable and enable, delete. Deleting asks for confirmation and removes the user from every share's access list.
- **Shares page:**
  - List shares with their path, read-only status and number of users.
  - Create a share with name, folder, comment, visible/hidden and read-only.
  - Edit and delete a share. Deleting asks for confirmation and says what happens to the data folder.
  - **Deleting the files too** (decided after v0.7.1, to be in v1.0): the administrator can ask for the share's folder to be deleted with the share. In the web UI it is a checkbox on the confirmation page, which also asks for the name of the share (task 04.11). The box is checked by default (task 04.12), and the administrator unchecks it to keep the files. On the command line it is `share del --delete-files` (task 04.10), and without the option the files are kept: the command asks no question, and scripts written for a released version must not start to delete files. This replaces the earlier decision that Sambadrome never deletes data in v1.
- **Access per share:** a list of users, each with `read` or `read/write`. Users are added and removed with htmx, without reloading the whole page.
- **Using the service layer:** every action goes through the service layer from epic 02, the same one the CLI uses. The web UI never calls `smbctl` directly.
- **Error handling:**
  - Validation errors from zod are shown next to the field they concern.
  - Errors from `smbctl` or `testparm` are shown as a message on the page, and the configuration is rolled back.
- **Lost updates:** `config.json` gets a revision number. Every form sends the revision it was loaded from. If the configuration has changed in the meantime (in another tab or through the CLI), the change is refused with a message to reload the page.
- **Tests:**
  - Route tests for every action, including validation errors and the revision conflict.
  - An integration test that creates a user and a share through HTTP and then uses the share with `smbclient`.

## Out of scope

- A recycle bin, and deleting single files.
- Status and audit log (epic 05).
- Several administrators.

## Done when

- [x] All actions above work in the browser and take effect without restarting the container. (Tested over HTTP. The access list with htmx was tried by hand in one browser during planning.)
- [ ] A share and a user created in the UI can be used with `smbclient` and from a Windows client, and the Windows check is done by hand. (Checked with `smbclient`. The Windows check remains.)
- [x] Invalid names, reserved names and paths with `..` are rejected with a clear message, both in the UI and in the service layer.
- [x] A change that `testparm` rejects is rolled back, and the UI says why.
- [x] A form loaded before another change is refused with a message to reload, instead of overwriting the other change.
- [x] Route tests and integration tests pass in CI.

## Questions to settle when planning

- Deleting a share's data: settled, offered before v1.0. In the web UI it is on by default: a checkbox on the confirmation page (tasks 04.11 and 04.12), which keeps the data when unchecked. On the command line it is off by default: `share del --delete-files` (task 04.10), because the command asks no question and existing scripts must keep the files.
- Pages: settled, a list plus a page for each user and share.
- Confirming a deletion: settled, a confirmation page that works without JavaScript. The name does not have to be typed, except to delete a share's files too.
- Changing access: settled, one user at a time, and each click takes effect at once.
- Changing a share's name or folder after creation: settled in epic 02, neither can be changed.

## References

- VISION.md: "Features in v1", "Example: creating a share", "Data model".
- Epic 02 (service layer) and epic 03 (layout, login, CSRF).

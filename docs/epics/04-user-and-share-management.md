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
  - Edit and delete a share. Deleting asks for confirmation and explains that the data folder is kept.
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

- Deleting a share's data from the UI. The data folder is always kept (see the open question below).
- Status and audit log (epic 05).
- Several administrators.

## Done when

- [ ] All actions above work in the browser and take effect without restarting the container.
- [ ] A share and a user created in the UI can be used with `smbclient` and from a Windows client, and the Windows check is done by hand.
- [ ] Invalid names, reserved names and paths with `..` are rejected with a clear message, both in the UI and in the service layer.
- [ ] A change that `testparm` rejects is rolled back, and the UI says why.
- [ ] A form loaded before another change is refused with a message to reload, instead of overwriting the other change.
- [ ] Route tests and integration tests pass in CI.

## Questions to settle when planning

- Should deleting a share be able to delete its data, or should that always be done by hand? (Open question in VISION.md. Recommendation: always by hand in v1.)
- Can a share's folder be changed after creation, and what happens to the existing data if so? (Recommendation: the folder cannot be changed. Delete and create the share again.)
- Should share names be changeable? Renaming changes the path clients use. (Recommendation: not in v1.)

## References

- VISION.md: "Features in v1", "Example: creating a share", "Data model".
- Epic 02 (service layer) and epic 03 (layout, login, CSRF).

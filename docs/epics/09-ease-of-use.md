---
id: "09"
title: Ease of use
milestone: v0.5
depends_on: ["03", "04", "05", "06"]
status: planned
---

# 09 Ease of use

## Goal

Make the web UI pleasant to use. After this epic, it looks like a modern product, on a computer and on a phone, in light and dark mode, and the form for a new share no longer starts with a folder that is refused.

The epic is done after 06 and before 07, although its number is higher. The numbers of 07 and 08 are used in finished task records, so they stay.

## Starting point

Found in the code and in a running container while writing this epic:

- **The folder of a new share starts as `/shares/_new`.** That is the address of the page, not a chosen default. `reply.page()` in `src/views.ts` gives every template the page's address as `path`, for the navigation. `share-new.eta` reads `path` as the folder that was typed. Submitted as it is, the form is always refused, because a folder must be relative to `/shares`.
- **The same clash the other way:** when the form is refused, the typed folder replaces the page's address, so "Shares" is no longer marked in the navigation.
- The unit test of the page does not look at the value of the field, and the integration tests always send a folder.
- **The look** is Pico CSS with almost no styling of its own (`public/app.css` is under 500 bytes): large headings and buttons, no logo, icons or colors for status, and details in plain tables. The dashboard is mostly headings with one line of text below them. The audit log's filter fills half the screen.
- **On a phone** (375 pixels wide), the navigation makes the page wider than the screen, and "Log out" is outside it.
- Dark mode follows the browser, through Pico CSS.
- The Content Security Policy allows styles, scripts and images from the web UI itself only. Inline styles and web fonts are blocked.

## Scope

### The folder of a new share

- The field starts empty, and an empty field still gives the folder the name of the share. `_new` is not the default: it is only a part of the page's address, and every share would then suggest the same folder.
- The field shows a fixed `/shares/` in front of it, so that it is clear what to type.
- The page's address gets a name in the templates that no form field uses, so that the two cannot replace each other again.
- Tests: the field is empty on a new form, keeps what was typed when the form is refused, and the navigation is still marked then. A share is created from the form exactly as the page shows it, with only the name typed.

### The look

The owner has approved the design in [docs/design/mockups.html](../design/mockups.html). Open the file in a browser: the bar at the top switches between the pages, light and dark mode, computer and phone, and the states "Normal", "Problem" and "Empty". The pages are built to look like it.

- **The style** is close to Supabase's dashboard: a neutral, almost black or white ground, thin lines in place of shadows, compact text, and green only as the accent. Nothing is copied from Supabase, neither its code, its logo nor its fonts.
- **Colors** are CSS variables with a value for each mode, as in the mockup. The most important ones:

  | | Light | Dark |
  |---|---|---|
  | Ground | `#fcfcfc` | `#171717` |
  | Panel | `#ffffff` | `#1f1f1f` |
  | Line | `#e2e2e2` | `#2e2e2e` |
  | Text, muted text | `#171717`, `#666666` | `#fafafa`, `#a0a0a0` |
  | Accent (logo, icon of the current page, status, focus) | `#00774a` | `#3ecf8e` |
  | Primary button | `#72e3ad` with dark text | `#006239` with white text |

  Yellow is only for what needs attention, and red only for errors and deleting.
- **Type:** the system's own fonts, 14 pixels on a computer. A monospace font for folders, addresses, versions, actions and table headings. No web fonts.
- **The logo** is a surdo, the big samba drum, drawn as the cylinder that stands for storage. It is used in the bar at the top, on the login and setup pages, and as the icon in the browser tab.
- **Icons** are a few from Lucide (ISC license), copied into the repository as SVG.
- **Our own stylesheet replaces Pico CSS.** The styles in the mockup below "The design" are the starting point for `public/app.css`. The Pico CSS file is removed, and the class names from it that the templates use.
- **Layout:** a bar at the top with the logo, the server's name when network discovery is on, "Password" and "Log out". A menu on the left with the four pages. On a phone, the menu is a row of four below the bar, and there is no menu button.
- **Dashboard:** four cards with the number of shares, users, connections and open files, a panel with the server's status, and the tables of connections and open files. When `smbd` does not run, a message at the top says so. The refresh every 10 seconds covers everything that comes from Samba's status.
- **Lists:** the button for a new share or user is at the top right. Status, hidden, read-only and "Nobody has access" are labels. An empty list says what to do next.
- **The page of a share:** the access of each user is a pair of buttons, "Read" and "Read/write", with the current one marked. Each click takes effect at once, as today.
- **Forms:** a panel with the label on the left and the field on the right, and "Cancel" next to the button that saves.
- **Deleting** is a red panel at the bottom of the page. It still leads to the page that asks for confirmation.
- **Messages** and labels are never told apart by color alone: they have an icon or a text as well.
- **Audit log:** the filter is on one line on a wide screen, and each result is a label.
- **Pages that are not in the mockup** (editing a share, a new user, confirming a deletion, changing the admin password and the error pages) use the same parts.
- **No information disappears.** The mockup has made-up data and short texts. Explanations that the pages have today are kept where the administrator needs them, such as what happens to connected clients, warnings with a command, and "Details" with Samba's own text.
- **On a phone,** tables become lists. A value that cannot stand alone there, such as "off" for encryption, gets the name of its column.
- What does not change: no frontend build, no SPA, no inline scripts or styles, no files from other servers, and every page works without JavaScript. The Content Security Policy is not loosened.
- **Accessibility:** contrast of at least WCAG AA in both modes, visible focus, labels on every field and icon button, and everything usable with the keyboard.

### Documentation

- VISION.md ("Tech stack", CSS, "Repository layout" and "Pages for users and shares"), CLAUDE.md ("Tech stack") and the README, where the changes affect them.
- `THIRD_PARTY_NOTICES.md`: Lucide is added, and Pico CSS is removed.

## Out of scope

- The first-run wizard's setup token. It stays as it is for now. The wizard only gets the new look.
- New features for shares, users or access, and a file browser.
- A switch for light and dark mode, or themes. The browser decides.
- Other languages than English.
- Changes to `smbctl`, `init-samba` or the sudoers rule. This epic does not need any.

## Done when

- [ ] On a new share, the folder field is empty and shows that it is below `/shares/`. With only a name typed, the share is created with a folder of the same name.
- [ ] A refused form keeps the typed folder, and "Shares" is still marked in the navigation.
- [x] The owner has approved the mockup.
- [ ] Every page follows the mockup in light and dark mode, also the pages that are not in it, and the logo is in the browser tab.
- [ ] Pico CSS is no longer in the repository or the image.
- [ ] No page is wider than the screen at 375 pixels, and everything in the navigation can be reached there.
- [ ] Every page works without JavaScript, and the Content Security Policy is as strict as before.
- [ ] Text and controls have at least WCAG AA contrast in both modes, checked with a tool.
- [ ] Unit tests, integration tests and the smoke test pass in CI.

## Questions to settle when planning

- The default folder: settled, empty, which gives the folder the name of the share.
- The style: settled, close to Supabase's dashboard, as in the mockup.
- The logo: settled, the drum.
- CSS: settled, a stylesheet of our own in place of Pico CSS, which the design would have to override almost everywhere.
- Icons: settled, Lucide, copied into the repository.
- **Old browsers:** the mockup uses `light-dark()` and `color-mix()`, which browsers have had since 2024. Is that enough? (Recommendation: yes.)

## References

- VISION.md: "Pages for users and shares", "Tech stack", "Success criteria".
- Epic 03: the layout, the wizard and the Content Security Policy.
- Epic 04: the pages for shares and users.
- Epic 05: the status on the dashboard and the audit log page.
- `docs/design/mockups.html`: the approved design.
- CLAUDE.md: "Tech stack", "Open source" (licenses).

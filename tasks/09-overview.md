# 09 Ease of use — task overview

Source: `docs/epics/09-ease-of-use.md`
Context files: `VISION.md`, `CLAUDE.md`, `docs/design/mockups.html` (the approved design), `tasks/.planning-09/decisions.md`

## Tasks

| ID | Title | Depends on | Goal in one line |
|---|---|---|---|
| [09.1](09.1-share-folder-field.md) | The folder field of a new share | – | The folder field starts empty behind a fixed `/shares/`, and the page's address is called `currentPage`, which no form field uses. Can be released on its own (D3). |
| [09.2](09.2-page-check.md) | A check of the pages in a browser | 09.1 | `npm run check:pages` opens every page with made-up data in the installed Chrome or Edge, fails on width, contrast, console errors, the keyboard (Tab and focus) and forms without JavaScript, saves screenshots (also of the design with `--mockup`), and runs in CI (D1). Its scenarios send the new share form with only a name, which needs 09.1. |
| [09.3](09.3-stylesheet-and-login.md) | New stylesheet, logo, and the pages without a menu | 09.1, 09.2 | The design's CSS becomes `public/app.css`, the logo is in the tab, the two layouts live side by side, and login, setup and the closed page get the new look. |
| [09.4](09.4-bar-and-menu.md) | The bar, the menu and the small pages | 09.3 | The layout for those who are logged in, with the menu that fits a phone and the server's name; "Change password" and the error pages move. |
| [09.5](09.5-dashboard.md) | The dashboard | 09.4 | Four cards, the Server panel, connections and open files, all refreshed every 10 seconds with "Updated". |
| [09.6](09.6-lists.md) | The lists of shares and users | 09.4 | Tables that become lists on a phone, labels, names in place of numbers, and empty lists that say what to do. |
| [09.7](09.7-forms.md) | The forms for shares and users | 09.4 | New share, edit share, new user and the two delete pages as panels with "Cancel". |
| [09.8](09.8-share-page.md) | The page of a share | 09.4 | Details, access with the pair "Read" and "Read/write" (htmx and without JavaScript), and the red panel. |
| [09.9](09.9-user-page.md) | The page of a user | 09.4 | Status as a label, enable and disable, shares, password and the red panel, with every explanation. |
| [09.10](09.10-audit-log.md) | The audit log | 09.4 | The filter on one line, a label per result with the reason and "Details", and paging in the footer. |
| [09.11](09.11-remove-pico-and-docs.md) | Pico CSS is removed, and the documents | 09.5–09.10 | The old layout and Pico CSS are gone, the check judges every page, and VISION, CLAUDE, the notices and epics 08 and 09 are up to date. |
| [09.12](09.12-open-low-findings.md) | The open low findings | 09.11 | The nine low findings left open in 09.2 to 09.11 are fixed: mostly missing unit tests, and one output line per problem about a select in the check. |

09.5 to 09.10 depend only on 09.4 and can be done in any order. Each of them touches its own templates and tests. The CSS rules they share (`.group`, `.text`, `.panel > .text` and its neighbours, `.sr-only`, and the column names on a phone) are added by 09.4; of the six, only 09.10 adds a rule, at the end of `public/app.css`. Some of them change different tests in the same test file (09.6, 09.7 and 09.8 in `test/unit/routes/shares.test.ts`; 09.6, 09.7 and 09.9 in `test/unit/routes/users.test.ts`; 09.5 and 09.10 in `test/integration/status-audit.test.ts`), and 09.1 and 09.3 have already moved lines in these files. The line numbers in the hunk headers of the tasks' diffs are only a guide; earlier tasks have moved lines. Each hunk is found by its context lines, and the file is changed by hand if `git apply` does not take the diff. Each task with a diff (09.5, 09.6, 09.8, 09.9, 09.10 and 09.11) says so before it.

The code in the tasks was tried in a prototype outside the repository, one commit per task, on Windows with Chrome. After each task, lint, typecheck, the unit tests and `npm run check:pages` passed, and after 09.11 the image was built and the smoke test and all 202 integration tests passed against it. At the end the check judged 49 pages in four views each and sent 34 forms without JavaScript, with no problem. As a test of the check itself, making the muted text lighter (`#999999`) made it report the contrast on every page. The check has not run on a GitHub runner yet. Not part of the prototype, and added to the plan after its first review: the test of the field with `command` in 09.3, the round with Tab and the focus after htmx in the check, the option `--mockup`, the page `refused` (a form larger than 16 KiB), and the console filter that skips only a refused page's own status. They are written against the design's CSS (`.app :focus-visible` and `.prefix:focus-within` with a 2-pixel outline in `--accent`) and the Chrome DevTools Protocol, but have not been run. Two of them carry their own fallback: the round with Tab passes on a page with nothing to focus (the closed page after 09.3), and if Chrome cannot load the 413 page, 09.2 removes that form from the check and 09.4 does not judge `refused`. `--mockup` stops the design from redrawing on `resize` during a screenshot.

## How Pico CSS and the new stylesheet live together

Every task leaves every page usable and every test passing (D4), also while some pages still have Pico CSS:

- **Two layouts.** 09.3 renames the old layout to `layout-pico.eta` (Pico CSS and `pico-app.css`, the old `app.css`) and writes a new `layout.eta` that links only the new `app.css`. Each page names one of them, so the two stylesheets never meet on one page. Each task from 09.4 to 09.10 moves its pages from `layout-pico` to `layout`. 09.11 removes `layout-pico.eta`, `pico-app.css` and the Pico CSS file.
- **Shared partials give markup for both.** `field.eta` puts a field in a `div.row` with `small.hint` and `small.err`, which Pico ignores or shows as before. `messages.eta` adds icons, which `pico-app.css` hides. `nav-link.eta` shows an icon only when the new layout asks for it. The rules of the new look are inside `.app`, the class of `<body>` in the new layout.
- **The same `<main>` and `#messages`.** htmx swaps the same parts in both layouts. If an htmx request on a Pico page gets an error page with the new look, htmx puts the new `<main>` into the page; it is shown without its styles, with all its text and its link, until that page moves (only the dashboard and the share page use htmx, moved in 09.5 and 09.8).
- **Both layouts have the logo in the browser tab** from 09.3 on.
- **The check knows the difference.** Until 09.11, `npm run check:pages` opens every page and sends every form, but judges width, contrast and the keyboard only on pages without Pico CSS, and says how many it skipped. `--all` judges them too. 09.11 removes the exception.

## How the look is checked (D1, D8)

Every task with a visual change (09.3 to 09.11) checks its pages in the same three ways, and says which pages in its plan:

1. `npm run check:pages` must pass, and its result decides. For each page it measures, at 375 pixels (as a phone) and 1280 pixels, in light and in dark mode, that the page is not wider than the screen, that every text has a contrast of at least 4.5:1 (3:1 for large text) and every field border at least 3:1 (WCAG AA), and that the browser's console has no error (a violation of the Content Security Policy included). In two of the views (`375-light` and `1280-dark`) it presses Tab through the page and fails on a link, button or field that Tab does not reach, that cannot be seen with the focus, or that shows no focus outline of at least 2 pixels with a contrast of at least 3:1. It sends every form with JavaScript turned off and checks the result and the address. It also changes access with htmx (the focus must stay on the clicked button) and waits for the dashboard's refresh (the focus must stay on the card).
2. The worker runs it as `npm run check:pages -- --mockup` and looks at the task's screenshots in `test/pages/screenshots/` next to the screenshots of the design that the same run saves (`mockup-<page>-<state>-<width>-<mode>.png`), in both modes and both widths. Each task names the pairs. This is to catch what the check cannot measure; real data is longer than the design's made-up data, and that is expected.
3. Lint, typecheck, unit tests, the image, the smoke test and the integration tests.

No step needs a browser by hand. The check uses the Chrome or Edge that is installed (or `CHROME_PATH`), through Node's built-in WebSocket and the Chrome DevTools Protocol. No package is added. CI runs it in the job `check` and uploads the screenshots when it fails.

## Every template

D7 asks that no information, warning, htmx behaviour or use without JavaScript is lost. Each template in `src/views` is covered by one task, and that task lists what the page has today and must keep:

| Template | Task | Notes |
|---|---|---|
| `layout.eta` | 09.1, 09.3, 09.4 | `currentPage` (09.1); the card (09.3); bar, menu, head of the page (09.4). |
| `nav-link.eta` | 09.1, 09.4, 09.11 | `currentPage`; icons; the branch without icon is removed. |
| `field.eta` | 09.1, 09.3 | `prefix`; row, hint, error, `placeholder`, `command`. |
| `messages.eta` | 09.3 | Icon and word per message; reload link and "Details" kept. |
| `icon.eta` (new) | 09.3 | Logo and Lucide icons, hidden from screen readers. |
| `csrf.eta`, `change.eta`, `new-password.eta`, `smb-password.eta` | – | Unchanged; they render through `field.eta`. |
| `login.eta`, `setup.eta`, `closed.eta` | 09.3 | The setup token stays (D6). |
| `account.eta`, `expired.eta`, `failed.eta`, `not-found.eta`, `refused.eta` | 09.4 | Error pages work logged in and logged out. |
| `dashboard.eta`, `status.eta` | 09.5 | Refresh, `hx-preserve` on "Details", network discovery. |
| `shares.eta`, `users.eta` | 09.6 | |
| `share-new.eta`, `share-edit.eta`, `share-fields.eta`, `checkbox.eta`, `user-new.eta`, `share-delete.eta`, `user-delete.eta` | 09.7 | |
| `share.eta`, `share-access.eta` | 09.8 | All htmx attributes and IDs for the focus. |
| `user.eta` | 09.9 | |
| `audit.eta` | 09.10 | Filter and paging without JavaScript. |

## Decisions

- D1: How should the look of the pages be checked (light and dark mode, 375 pixels wide, contrast, without JavaScript), when the tasks are implemented while the owner is away? → Script, also in CI: a script in the repository, `npm run check:pages`, starts the web UI with made-up data and opens every page in the Chrome or Edge that is already installed. It fails on a page wider than 375 pixels, on text below WCAG AA contrast and on forms that do not work without JavaScript, and it saves screenshots. CI runs it too. No new packages.

D2 to D10 are the owner's scope from the top of `tasks/.planning-09/decisions.md`, which is binding. That file gives the scope as a list without numbers; the planner numbered its points here so that the tasks can cite them, and the numbers are not in `decisions.md`.

- D2: `docs/design/mockups.html` is the approved design. The style, the logo, the icons and the choice to replace Pico CSS are not reopened. The CSS below "The design" in that file is the starting point for `public/app.css`.
- D3: The bug in the folder field of a new share is the first task, on its own, so it can be released before the new look. The page's address and the form field were both called "path" in the templates (`src/views.ts` and `src/views/share-new.eta`).
- D4: Every task leaves all pages usable and the tests passing, also while some pages still have the old look. The overview says how Pico CSS and the new stylesheet live together until the last page is moved.
- D5: Old browsers are settled: `light-dark()` and `color-mix()` are fine. The epic is updated to say so (09.3).
- D6: The setup token stays. The wizard only gets the new look.
- D7: The mockup has made-up data and short texts. Every template in `src/views` is gone through, also those without a mockup, so that no information, warning, htmx behaviour or use without JavaScript is lost.
- D8: Each task with a visual change says how it is checked: light and dark mode, 375 pixels wide, contrast of at least WCAG AA, and without JavaScript.
- D9: `smbctl`, `init-samba` and the sudoers rule are not changed, and the Content Security Policy is not loosened. No task touches them.
- D10: The tasks are numbered 09.1, 09.2 and so on, with this overview. Epic 09 comes before 07 and 08.

## Assumptions

The page check:

- It measures the keyboard in two of the four views of each page (`375-light` and `1280-dark`), so that each width and each mode is covered once and the run stays short. It does not measure the colors under the mouse. The keyboard order follows the markup, and the check does not judge the order, only that everything is reached.
- It is part of the job `check` in CI and stops the image when it fails, like a unit test. Screenshots are uploaded only when it fails, and have made-up data only. The job's name is kept, as branch protection may refer to it.
- **Risk on CI:** the check has only run on Windows. Ubuntu's fonts for `system-ui` are wider, so a page that fits 375 pixels on Windows can be wider on the runner. If CI fails only in `npm run check:pages` and only on width, the fix is in the CSS (such as `overflow-wrap: anywhere`, `min-width: 0` or `flex-wrap: wrap` on the part that is too wide), not in the check: the 375 pixels are the owner's requirement. The screenshots are in the failed run's artifact `pages`.
- The routes and their unit tests are right. When the check disagrees with them (a route, a status, an address or a message), the check is changed, not the code.
- `--mockup` screenshots the approved design from its own file in the same Chrome. The comparison is done by looking: the check cannot know whether a page looks right.
- Its made-up data uses generic names (`alice`, `bob`, `tv`) and `192.168.1.x` addresses only, and names of the full 32 characters so that a phone has to show them.
- On a CI machine Chrome runs with `--no-sandbox`, because the runner may not give the sandbox its rights; only pages on `127.0.0.1` are opened.

The folder of a new share (09.1):

- A commit of its own that depends on nothing. Pushing it to `main` publishes `edge`. No version tag or changelog, as those come with epic 08.
- The page's address is `currentPage` in the templates; the typed folder keeps the name `path`, which is also the field's name.
- `/shares/` in front of the field is only shown, and is read out with the field (`aria-describedby`). Somebody who types `/shares/data` is told that the folder must be relative, as today.

The look:

- Login, setup, the closed page and the error pages for those who are not logged in use the card in the middle, without a bar.
- The dashboard's whole content below the heading is `#status`, and "Updated" next to the heading is swapped with it (`hx-swap-oob`). The numbers of shares and users are therefore refreshed as well. The cards that are links have IDs, so the keyboard focus survives a refresh.
- The message that Samba is not running has no `role="alert"`, as a screen reader would read it out every 10 seconds. Its text is the mockup's "Samba is not running." and the CLI keeps "smbd is not running".
- Connections and open files keep their panels when they are empty, with "Nobody is connected." and "No files are open." They are left out only when Samba's state is not known or it does not run.
- The name and address in the Server panel are shown when discovery is on, as today. Otherwise only "Discovery: Off".
- The lists show the names of users and shares in place of their number, as in the mockup; a user without shares shows "None". The last column of the shares is called "Options". Empty lists say "There are no shares yet" and "There are no users yet" as their heading.
- The current level in the pair of buttons has `aria-pressed="true"` and `type="button"`, so a click on it changes nothing and writes nothing to the audit log. The other one submits.
- Warnings are yellow with a triangle, notes are neutral with an "i". Both keep the words "Warning:" and "Note:". The mockup has neither.
- "Cancel" replaces "Go back without saving/deleting", and "Back to …" becomes the small link above the heading, with "Back to <page>" as its accessible name, in the page's own case ("Back to Shares", "Back to Data").
- The page of a share or user has only its name as heading, as in the mockup. The title of the browser tab keeps "Share Data" and "User alice".
- The "Password" link in the bar has the accessible name "Change password"; on a phone only its icon shows. Enable and disable on a user's page are "Enable" and "Disable", described by the paragraph about what they do.
- The new share form's name field is labelled "Name", and the folder has the placeholder "the name of the share".
- Icons are SVG in the template `icon.eta`, with Lucide's license text in a comment there, and Lucide is listed in `THIRD_PARTY_NOTICES.md`. `public/logo.svg` has one green (`#1a9a63`) that can be seen on light and dark tabs; older Safari versions use a letter.
- Column names on a phone come from `data-label` and CSS, only where the value cannot stand alone (encryption, share, since, access, shares, who).
- `noDescendingSpecificity` is turned off at the top of `app.css` with a comment, because the approved styles are written in that order.
- The Content Security Policy is not touched. `data:` for images is no longer needed when Pico CSS is gone, and can be removed in epic 07.
- Screenshots in the README come with epic 08.
- Ticking "pass in CI" in the epic happens after the first run on GitHub, as for the earlier epics.

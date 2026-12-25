import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { addUser } from "../../src/samba/users.ts";
import { PASSWORD, type TestWeb, withWeb } from "../unit/web.ts";
import { Chrome } from "./chrome.ts";
import { AUDIT, LONG_SHARE, LONG_USER, NORMAL, status } from "./made-up-data.ts";

// Opens every page of the web UI in the Chrome or Edge that is installed, with made-up data and a
// fake smbctl. It fails on a page that is wider than a phone, on text without enough contrast, on
// errors in the console, on a link, button or field that Tab does not reach or that shows no
// focus, and on a form that does not work without JavaScript. The screenshots are for looking at
// the pages next to those of the approved design (--mockup): the script does not know whether
// they look right.

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const inPage = await readFile(join(import.meta.dirname, "in-page.js"), "utf8");
/** Calls one of the functions in in-page.js. */
const call = (name: string, ...args: unknown[]) =>
  `${inPage.trim().replace(/;$/, "")}.${name}(${args.map((arg) => JSON.stringify(arg)).join(", ")})`;
const SIZES = [
  { width: 375, height: 812, mobile: true },
  { width: 1280, height: 800, mobile: false },
];
/** Also saves screenshots of the approved design, docs/design/mockups.html. */
const MOCKUP = process.argv.includes("--mockup");
const TAB = { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 };
/** The views in which the check presses Tab through the page: each width and each mode once. */
const TAB_VIEWS = ["375-light", "1280-dark"];

const problems: string[] = [];
let judged = 0;
let forms = 0;

/** What the check does with one web UI, which has data of its own. */
class Visitor {
  readonly #chrome: Chrome;
  readonly #origin: string;
  /** The status and the errors in the console of the last page. */
  #status = 0;
  #errors: string[] = [];
  /** The addresses of the pages that were loaded. */
  readonly #documents = new Set<string>();

  constructor(chrome: Chrome, origin: string) {
    this.#chrome = chrome;
    this.#origin = origin;
    chrome.listen((method, params) => {
      if (method === "Network.responseReceived" && params.type === "Document") {
        const response = params.response as { status: number; url: string };
        this.#status = response.status;
        this.#documents.add(response.url);
      }
      if (method === "Runtime.exceptionThrown") {
        this.#errors.push(JSON.stringify(params.exceptionDetails));
      }
      if (method === "Log.entryAdded") {
        const entry = params.entry as { source: string; level: string; text: string; url?: string };
        // Chrome reports the status of a page that refuses a form, which the check expects. Every
        // other error is a problem, also a violation of the Content Security Policy.
        const refused = entry.source === "network" && this.#documents.has(entry.url ?? "");
        if (entry.level === "error" && !refused)
          this.#errors.push(`${entry.text} ${entry.url ?? ""}`);
      }
    });
  }

  async #load(what: string, action: () => Promise<unknown>, expected: number): Promise<void> {
    this.#errors = [];
    try {
      await this.#chrome.load(action);
    } catch (error) {
      throw new Error(`${what} did not load`, { cause: error });
    }
    if (this.#status !== expected) {
      problems.push(`${what}: the status is ${this.#status}, not ${expected}`);
    }
    for (const error of this.#errors) problems.push(`${what}: ${error}`);
  }

  async #navigate(url: string, options: { script: boolean; status?: number }): Promise<void> {
    await this.#chrome.send("Emulation.setScriptExecutionDisabled", { value: !options.script });
    const go = () => this.#chrome.send("Page.navigate", { url: this.#origin + url });
    await this.#load(url, go, options.status ?? 200);
  }

  /** Opens a page and judges it. */
  async page(url: string, name: string, expected = 200): Promise<void> {
    await this.#navigate(url, { script: true, status: expected });
    await this.judge(name);
  }

  /** Opens a page without JavaScript, for submit(). */
  open(url: string): Promise<void> {
    return this.#navigate(url, { script: false });
  }

  /** Whether the element on the page that is open can be seen. */
  visible(selector: string): Promise<boolean> {
    return this.#chrome.evaluate(
      `document.querySelector(${JSON.stringify(selector)}).checkVisibility()`,
    );
  }

  /** Runs a script in the page that is open, also in one without JavaScript. */
  async evaluate(script: string): Promise<void> {
    await this.#chrome.evaluate(script);
  }

  /** Clicks the element on the page that is open, also on one without JavaScript. */
  async click(selector: string): Promise<void> {
    await this.#chrome.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }

  /** Fills in a form on a page without JavaScript. Returns the text of the messages that follow. */
  async form(
    page: string,
    action: string,
    fields: Record<string, string>,
    expected: { status?: number; url: string },
  ): Promise<string> {
    await this.open(page);
    return this.submit(action, fields, expected);
  }

  /** The same with a form on the page that is open. */
  async submit(
    action: string,
    fields: Record<string, string>,
    expected: { status?: number; url: string },
  ): Promise<string> {
    forms++;
    await this.#load(
      `the form ${action}`,
      () => this.#chrome.evaluate(call("submit", action, fields)),
      expected.status ?? 200,
    );
    const { url, htmx, messages } = await this.#chrome.evaluate<{
      url: string;
      htmx: string;
      messages: string;
    }>(`({
      url: location.pathname + location.search,
      htmx: typeof window.htmx,
      messages: document.getElementById("messages")?.innerText ?? "",
    })`);
    if (url !== expected.url)
      problems.push(`the form ${action} leads to ${url}, not ${expected.url}`);
    if (htmx !== "undefined") problems.push(`the form ${action} was sent with JavaScript`);
    return messages;
  }

  /**
   * Changes access with htmx, which must replace the list and the messages but not the page, and
   * keep the focus on the button that was clicked (a new button with the same id).
   */
  async access(share: string, fields: Record<string, string>, message: string): Promise<void> {
    await this.#navigate(`/shares/${share}`, { script: true });
    const found = await this.#chrome.evaluate<{ text: string; clicked: string; focused: string }>(
      `(async () => {
        window.stayed = true;
        const clicked = ${call("submit", `/shares/${share}/access`, fields)};
        const text = () => document.getElementById("messages").innerText;
        for (let i = 0; i < 100 && text() === ""; i++) await new Promise((done) => setTimeout(done, 50));
        // htmx puts the focus back right after the swap.
        await new Promise((done) => setTimeout(done, 100));
        if (!window.stayed) return { text: "the page was loaded again", clicked, focused: clicked };
        return { text: text(), clicked, focused: document.activeElement?.id ?? "" };
      })()`,
    );
    if (!found.text.includes(message)) {
      problems.push(`access with htmx: "${found.text}", not "${message}"`);
    }
    if (found.clicked === "") {
      problems.push("access with htmx: the button has no id, so htmx cannot keep the focus on it");
    } else if (found.focused !== found.clicked) {
      problems.push(
        `access with htmx: the focus is on "${found.focused}", not on "${found.clicked}"`,
      );
    }
  }

  /** Presses Tab through the page that is open, as a person with a keyboard. */
  async #tab(view: string): Promise<void> {
    await this.#chrome.evaluate(call("startTab"));
    let over = false;
    for (let i = 0; i < 300 && !over; i++) {
      for (const type of ["rawKeyDown", "keyUp"]) {
        await this.#chrome.send("Input.dispatchKeyEvent", { type, ...TAB });
      }
      over = await this.#chrome.evaluate<boolean>(call("tabbed"));
    }
    const found = await this.#chrome.evaluate<string[]>(call("endTab"));
    if (!over) found.push("Tab did not come round after 300 presses");
    problems.push(...found.map((problem) => `${view}: ${problem}`));
  }

  /** Waits for htmx to refresh the dashboard, which must keep the focus and "Updated" in the heading. */
  async refresh(): Promise<void> {
    await this.#navigate("/", { script: true });
    const found = await this.#chrome.evaluate<string>(`(async () => {
      document.getElementById("fig-shares").focus();
      const updated = () => document.getElementById("updated").textContent;
      const before = updated();
      for (let i = 0; i < 150 && updated() === before; i++) await new Promise((done) => setTimeout(done, 100));
      if (updated() === before) return "the dashboard was not refreshed";
      if (document.querySelectorAll("#updated, #status").length !== 2) return "a part is missing or twice";
      return document.activeElement.id === "fig-shares" ? "" : "the focus was lost";
    })()`);
    if (found) problems.push(`the dashboard: ${found}`);
  }

  /**
   * Measures the page that is open in both sizes, light and dark, and takes screenshots. In two of
   * the four views it also presses Tab through the page.
   */
  async judge(name: string): Promise<void> {
    judged++;
    for (const size of SIZES) {
      await this.#chrome.send("Emulation.setDeviceMetricsOverride", {
        ...size,
        deviceScaleFactor: 1,
      });
      for (const mode of ["light", "dark"]) {
        await this.#chrome.send("Emulation.setEmulatedMedia", {
          features: [
            { name: "prefers-color-scheme", value: mode },
            { name: "prefers-reduced-motion", value: "reduce" },
          ],
        });
        const view = `${name}-${size.width}-${mode}`;
        const found = await this.#chrome.evaluate<string[]>(call("measure"));
        problems.push(...found.map((problem) => `${view}: ${problem}`));
        const { data } = await this.#chrome.send("Page.captureScreenshot", {
          captureBeyondViewport: true,
        });
        await writeFile(join(SCREENSHOTS, `${view}.png`), String(data), "base64");
        // After the screenshot, so that no focus outline is in it.
        if (TAB_VIEWS.includes(`${size.width}-${mode}`)) await this.#tab(view);
      }
    }
  }
}

function expect(what: string, found: string, wanted: string): void {
  if (!found.includes(wanted)) problems.push(`${what}: "${found}", not "${wanted}"`);
}

const lastShare = async (web: TestWeb) => (await web.store.load()).shares.at(-1);

const logIn = (visitor: Visitor) =>
  visitor.form("/login", "/login", { password: PASSWORD }, { url: "/" });

/** The pages before the login, and those about the administrator. */
async function administrator(visitor: Visitor, web: TestWeb): Promise<void> {
  await visitor.page("/setup", "setup");
  const typed = { password: PASSWORD, repeat: PASSWORD };
  await visitor.form(
    "/setup",
    "/setup",
    { token: "wrong", ...typed },
    { status: 401, url: "/setup" },
  );
  await visitor.judge("setup-refused");
  const token = /setup token: ([0-9a-f]{32})/.exec(web.log())?.[1] ?? "";
  await visitor.submit("/setup", { token, ...typed }, { url: "/" });
  await visitor.submit("/logout", {}, { url: "/login" });
  await visitor.page("/login", "login");
  await visitor.form("/login", "/login", { password: "x" }, { status: 401, url: "/login" });
  await visitor.judge("login-refused");
  await logIn(visitor);
  await visitor.page("/account", "account");
  const changed = { password: `${PASSWORD} 2`, repeat: `${PASSWORD} 2` };
  await visitor.form(
    "/account",
    "/account",
    { current: "x", ...changed },
    { status: 401, url: "/account" },
  );
  await visitor.judge("account-refused");
  const text = await visitor.submit(
    "/account",
    { current: PASSWORD, ...changed },
    { url: "/account" },
  );
  expect("a new admin password", text, "The password was changed.");
  await visitor.judge("account-changed");
  await visitor.form("/", "/logout", { _csrf: "wrong" }, { status: 403, url: "/logout" });
  await visitor.judge("expired");
  await visitor.submit("/logout", {}, { url: "/login" });
  await visitor.submit("/login", { _csrf: "wrong", password: "x" }, { status: 403, url: "/login" });
  await visitor.judge("expired-logged-out");
  await writeFile(join(web.dir, "admin.json"), "{");
  await visitor.page("/", "closed", 503);
}

/** The form for a new share with several storages, with a disk that is not mounted, and with none. */
async function severalStorages(visitor: Visitor, web: TestWeb): Promise<void> {
  const { service } = web;
  const before = { storages: service.storages, folderMissing: service.folderMissing };
  const long = "a-storage-name-of-32-letters-123";
  const files = join(web.dir, "files");
  service.storages = [
    ...before.storages,
    { name: "files", dir: files },
    { name: long, dir: join(web.dir, long) },
  ];
  await visitor.page("/shares/_new", "share-new-storages");
  await visitor.open("/shares/_new");
  // "required" would stop the browser from sending the form without a choice.
  await visitor.evaluate(
    `for (const radio of document.querySelectorAll("[type=radio]")) radio.required = false`,
  );
  await visitor.submit("/shares", { name: "Stored" }, { status: 422, url: "/shares" });
  await visitor.judge("share-new-storages-refused");
  const fields = { name: "Stored", storage: "files" };
  const text = await visitor.submit("/shares", fields, { url: "/shares/Stored" });
  expect("a share in a storage", text, "Share 'Stored' was created.");
  expect("its storage", JSON.stringify(await lastShare(web)), '"storage":"files"');

  // The new share is now the only one in "files", so its disk can seem to be missing.
  service.folderMissing = async (dir) => dir === files;
  await visitor.page("/shares/_new", "share-new-storages-not-mounted");
  service.storages = [];
  await visitor.page("/shares/_new", "share-new-no-storage");
  Object.assign(service, before);
}

/** The dashboard and the pages of a share with storages in every state. */
async function storageStates(visitor: Visitor, web: TestWeb): Promise<void> {
  const { service } = web;
  const before = { storages: service.storages, folderMissing: service.folderMissing };
  const long = "a-storage-name-of-32-letters-123";
  const files = join(web.dir, "files");
  // "files" has the share that severalStorages() made.
  const several = [
    ...before.storages,
    { name: "files", dir: files },
    { name: long, dir: join(web.dir, long) },
  ];
  service.storages = several;
  await visitor.page("/", "dashboard-storages");

  service.storages = several.filter((storage) => storage.name !== "files");
  await visitor.page("/", "dashboard-storage-gone");
  await visitor.page("/shares", "shares-storage-gone");
  await visitor.page("/shares/Stored", "share-storage-gone");
  await visitor.page("/shares/Stored/delete", "share-delete-storage-gone");

  // Every disk with shares, so that the message also has the longest name of a share.
  service.storages = several;
  service.folderMissing = async () => true;
  await visitor.page("/", "dashboard-disk-not-mounted");
  service.folderMissing = before.folderMissing;

  service.storages = [];
  await visitor.page("/", "dashboard-no-storage");
  Object.assign(service, before);
}

/** Every page with data. */
async function normal(visitor: Visitor, web: TestWeb): Promise<void> {
  web.service.output(
    "status",
    status(
      { user: "alice", share: "Data", file: "budget.xlsx" },
      { user: LONG_USER, share: LONG_SHARE, file: `${"a-long-file-name-".repeat(8)}.jpg` },
    ),
  );
  for (let i = 0; i < 15; i++) for (const entry of AUDIT) await web.audit.append(entry);
  await logIn(visitor);
  await visitor.page("/", "dashboard");
  await visitor.refresh();
  await visitor.page("/shares", "shares");
  await visitor.page("/shares/_new", "share-new");
  await severalStorages(visitor, web);
  await storageStates(visitor, web);
  await visitor.page("/shares/Data", "share");
  await visitor.page(`/shares/${LONG_SHARE}`, "share-long");
  await visitor.page("/shares/Backup", "share-nobody");
  await visitor.page("/shares/Data/edit", "share-edit");
  // A backup that Samba does not count, so that the page's warning is judged too.
  const bands = join(web.service.sharesDir, "mac", "Mac.backupbundle", "bands");
  await mkdir(bands, { recursive: true });
  await writeFile(join(bands, "0"), "");
  await visitor.page("/shares/Mac", "share-time-machine");
  await visitor.page("/shares/Mac/edit", "share-edit-time-machine");
  await visitor.page("/shares/Mac/delete", "share-delete-backups");
  await visitor.page("/shares/Laptops", "share-time-machine-no-limit");
  await visitor.page("/shares/Laptops/edit", "share-edit-time-machine-no-limit");
  // A folder that does not exist has nothing to offer, so it is made with a file in it.
  const long = NORMAL.shares.find((share) => share.name === LONG_SHARE)?.path ?? "";
  await mkdir(join(web.service.sharesDir, long), { recursive: true });
  await writeFile(join(web.service.sharesDir, long, "file"), "x".repeat(5000));
  await visitor.page(`/shares/${LONG_SHARE}/delete`, "share-delete");
  // A folder that is a mount point, so the page says why the files stay.
  web.service.mountPoints = async () => [join(web.service.sharesDir, "media", "films")];
  await visitor.page("/shares/Films/delete", "share-delete-mount-point");
  await visitor.page("/users", "users");
  await visitor.page("/users/_new", "user-new");
  await visitor.page("/users/alice", "user");
  await visitor.page("/users/tv", "user-disabled");
  await visitor.page(`/users/${LONG_USER}`, "user-long");
  await visitor.page("/users/bob", "user-no-shares");
  await visitor.page("/users/tv/delete", "user-delete");
  await visitor.page("/users/bob/delete", "user-delete-no-shares");
  await visitor.page("/audit", "audit");
  await visitor.page("/audit?page=2", "audit-last-page");
  await visitor.page("/audit?action=user.add&target=nothing", "audit-no-match");
  await visitor.page("/nothing", "not-found", 404);
}

/** The box that deletes a share's files, and the name that confirms it, without JavaScript. */
async function deletingFiles(visitor: Visitor, web: TestWeb): Promise<void> {
  await visitor.form("/shares/_new", "/shares", { name: "Gone" }, { url: "/shares/Gone" });
  await mkdir(join(web.service.sharesDir, "Gone"), { recursive: true });
  web.service.output("share-setaside", ".sambadrome-deleting-abc123\n");
  const url = "/shares/Gone/delete";
  await visitor.open(url);
  const name = "#confirmName";
  const withFiles = ".with-files";
  if (!(await visitor.visible(name))) problems.push("the name does not show on the opened page");
  if (!(await visitor.visible(withFiles))) problems.push("the button does not name the files");
  await visitor.click("#deleteFiles");
  if (await visitor.visible(name)) problems.push("the name shows for an unchecked box");
  if (await visitor.visible(withFiles)) problems.push("the button names files that are kept");
  await visitor.judge("share-delete-keep-files");
  await visitor.click("#deleteFiles");
  await visitor.judge("share-delete-files");
  const wrong = { deleteFiles: "on", confirmName: "gone" };
  await visitor.submit(url, wrong, { status: 422, url });
  if (!(await visitor.visible(name))) problems.push("the name does not show with its error");
  await visitor.judge("share-delete-files-refused");
  const right = { deleteFiles: "on", confirmName: "Gone" };
  const text = await visitor.submit(url, right, { url: "/shares" });
  expect("deleted files", text, "Share 'Gone' was deleted, and so were its files.");
  await visitor.judge("share-delete-files-done");
}

/** Every form that makes a change, without JavaScript. */
async function changes(visitor: Visitor, web: TestWeb): Promise<void> {
  await logIn(visitor);
  let text = await visitor.form("/shares/_new", "/shares", { name: "New" }, { url: "/shares/New" });
  expect("a new share", text, "Share 'New' was created.");
  expect("its folder", (await lastShare(web))?.path ?? "", "New");
  text = await visitor.submit(
    "/shares/New/access",
    { user: "alice", level: "r" },
    { url: "/shares/New" },
  );
  expect("access", text, "User 'alice' has read access to 'New'.");
  await visitor.judge("share-changed");
  text = await visitor.submit(
    "/shares/New/access",
    { user: "alice", level: "rw" },
    { url: "/shares/New" },
  );
  expect("more access", text, "Note: clients that are already connected");
  await visitor.judge("share-note");
  text = await visitor.submit(
    "/shares/New/access/remove",
    { user: "alice" },
    { url: "/shares/New" },
  );
  expect("no access", text, "User 'alice' has no access to 'New'.");
  await visitor.access(
    "New",
    { user: "alice", level: "r" },
    "User 'alice' has read access to 'New'.",
  );
  await visitor.access("New", { user: "alice", level: "rw" }, "read/write access to 'New'.");
  text = await visitor.form(
    "/shares/New/edit",
    "/shares/New/edit",
    { comment: "Text", hidden: "on", readOnly: "on" },
    { url: "/shares/New" },
  );
  expect("an edited share", text, "Share 'New' was changed.");
  expect("its fields", JSON.stringify(await lastShare(web)), '"readOnly":true');
  text = await visitor.form("/shares/New/delete", "/shares/New/delete", {}, { url: "/shares" });
  expect("a deleted share", text, "Share 'New' was deleted. Its files are kept.");
  await deletingFiles(visitor, web);

  await visitor.open("/shares/_new");
  const limit = "#timeMachineGB";
  if (await visitor.visible(limit)) problems.push("the limit shows before Time Machine is checked");
  await visitor.click("#timeMachine");
  if (!(await visitor.visible(limit))) problems.push("the limit does not show for Time Machine");
  const timeMachine = { name: "Time", timeMachine: "on", timeMachineGB: "500" };
  text = await visitor.submit("/shares", timeMachine, { url: "/shares/Time" });
  expect("a Time Machine share", text, "Share 'Time' was created.");
  expect("its limit", JSON.stringify(await lastShare(web)), '"timeMachineGB":500');
  text = await visitor.form(
    "/shares/Time/edit",
    "/shares/Time/edit",
    { timeMachineGB: "250" },
    { url: "/shares/Time" },
  );
  expect("a new limit", text, "Share 'Time' was changed.");
  expect("the stored limit", JSON.stringify(await lastShare(web)), '"timeMachineGB":250');
  await visitor.open("/shares/Time");
  await visitor.submit(
    "/shares/Time/access",
    { user: "alice", level: "r" },
    { url: "/shares/Time" },
  );
  // Nobody can write now, which the page of a Time Machine share says.
  await visitor.judge("share-time-machine-readers");
  const edit = "/shares/Time/edit";
  text = await visitor.form(edit, edit, { timeMachine: "" }, { url: "/shares/Time" });
  expect("Time Machine off", text, "Share 'Time' was changed.");

  // An ordinary share: the limit comes with the check mark.
  await visitor.open(edit);
  if (await visitor.visible(limit)) problems.push("the limit shows on the edit page without it");
  await visitor.click("#timeMachine");
  if (!(await visitor.visible(limit))) problems.push("the limit does not show on the edit page");
  await visitor.judge("share-edit-time-machine-checked");
  text = await visitor.submit(edit, { timeMachine: "on" }, { url: "/shares/Time" });
  expect("Time Machine on", text, "Share 'Time' was changed.");
  expect("no limit", JSON.stringify(await lastShare(web)), '"timeMachine":true');

  const password = "alice-first-pw1";
  text = await visitor.form(
    "/users/_new",
    "/users",
    { name: "eve", password: "short", repeat: "short" },
    { url: "/users" },
  );
  expect("a new user", text, "Warning: the password has fewer than 8 characters.");
  await visitor.judge("users-warning");
  text = await visitor.form("/users/eve", "/users/eve/disable", {}, { url: "/users/eve" });
  expect("a disabled user", text, "User 'eve' is disabled.");
  text = await visitor.submit("/users/eve/enable", {}, { url: "/users/eve" });
  expect("an enabled user", text, "User 'eve' is enabled.");
  text = await visitor.submit(
    "/users/eve/password",
    { password, repeat: password },
    { url: "/users/eve" },
  );
  expect("a new password", text, "The password of 'eve' was changed.");
  text = await visitor.form("/users/eve/delete", "/users/eve/delete", {}, { url: "/users" });
  expect("a deleted user", text, "User 'eve' was deleted.");
  const filter = { action: "user.del", target: "eve" };
  await visitor.form("/audit", "/audit", filter, { url: "/audit?action=user.del&target=eve" });
  await visitor.judge("audit-filter");
}

/** Everything that can go wrong. */
async function trouble(visitor: Visitor, web: TestWeb): Promise<void> {
  const { service } = web;
  await logIn(visitor);
  service.fail("status", 4, "smbd is not running");
  await visitor.page("/", "dashboard-stopped");
  service.fail(
    "status",
    1,
    `s6-ipcclient: fatal: unable to connect to /run/sambadrome-smbctl/socket: Connection refused ${"and more text ".repeat(20)}`,
  );
  await visitor.page("/", "dashboard-unreadable");

  const refused = { name: "New", path: "../new" };
  await visitor.form("/shares/_new", "/shares", refused, { status: 422, url: "/shares" });
  await visitor.judge("share-new-refused");
  // The limit is checked before "Read-only", so each error needs a form of its own.
  const backup = { name: "Time", timeMachine: "on", readOnly: "on" };
  for (const [timeMachineGB, name] of [
    ["0", "share-new-time-machine"],
    ["500", "share-new-time-machine-read-only"],
  ] as const) {
    const fields = { ...backup, timeMachineGB };
    await visitor.form("/shares/_new", "/shares", fields, { status: 422, url: "/shares" });
    await visitor.judge(name);
  }
  // Films is read-only, so Time Machine is refused at its check mark.
  const films = "/shares/Films/edit";
  await visitor.form(films, films, { timeMachine: "on" }, { status: 422, url: films });
  await visitor.judge("share-edit-time-machine-refused");
  const bad = { comment: "100 %" };
  await visitor.form("/shares/Data/edit", "/shares/Data/edit", bad, {
    status: 422,
    url: "/shares/Data/edit",
  });
  await visitor.judge("share-edit-refused");
  const user = { name: "root", password: "x", repeat: "x" };
  await visitor.form("/users/_new", "/users", user, { status: 422, url: "/users" });
  await visitor.judge("user-new-refused");
  const differs = { password: "x", repeat: "y" };
  await visitor.form("/users/alice", "/users/alice/password", differs, {
    status: 422,
    url: "/users/alice/password",
  });
  await visitor.judge("user-refused");
  // A form larger than the body limit (16 KiB) gets the page refused.eta.
  const large = "x".repeat(20_000);
  await visitor.form(
    "/users/_new",
    "/users",
    { name: "eve", password: large, repeat: large },
    { status: 413, url: "/users" },
  );
  await visitor.judge("refused");

  service.fail("apply", 1, `testparm rejected smb.conf: ${"a long line ".repeat(20)}`);
  const access = { user: "bob", level: "r" };
  await visitor.form("/shares/Data", "/shares/Data/access", access, {
    status: 500,
    url: "/shares/Data/access",
  });
  await visitor.judge("share-failed");
  service.succeed("apply");
  service.output("share-mkdir", "exists 0:0 755 no-access\n");
  await visitor.form("/shares/_new", "/shares", { name: "Old" }, { url: "/shares/Old" });
  await visitor.judge("share-warning");

  // Somebody else makes a change while the form is open.
  await visitor.open("/shares/Old/delete");
  await addUser(service, { name: "eve", password: "secret123" });
  await visitor.submit("/shares/Old/delete", {}, { status: 409, url: "/shares/Old/delete" });
  await visitor.judge("share-delete-refused");
  await writeFile(web.store.file, "{");
  await visitor.page("/shares", "failed", 500);
}

/** No shares and no users. */
async function empty(visitor: Visitor, web: TestWeb): Promise<void> {
  await logIn(visitor);
  await visitor.page("/", "dashboard-empty");
  await visitor.page("/shares", "shares-empty");
  await visitor.page("/users", "users-empty");
  await visitor.form("/shares/_new", "/shares", { name: "First" }, { url: "/shares/First" });
  await visitor.judge("share-no-users");
  await rm(web.audit.file);
  await visitor.page("/audit", "audit-empty");
}

/**
 * Screenshots of the approved design, to compare with those of the pages:
 * mockup-<page>-<state>-<width>-<mode>.png. The design reads its state from the address.
 */
async function mockup(chrome: Chrome): Promise<void> {
  const url = pathToFileURL(join(import.meta.dirname, "../../docs/design/mockups.html")).href;
  await chrome.send("Emulation.setScriptExecutionDisabled", { value: false });
  await chrome.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    mobile: false,
    deviceScaleFactor: 1,
  });
  await chrome.load(() => chrome.send("Page.navigate", { url }));
  // The design draws the page again on "resize" and sets the frame's height to the window's. A
  // screenshot beyond the viewport can resize it after the clip was measured, so the design must
  // not hear that event. A listener that captures runs before the design's own.
  await chrome.evaluate(
    `addEventListener("resize", (event) => event.stopImmediatePropagation(), { capture: true })`,
  );
  const pages = [
    "dashboard",
    "shares",
    "share",
    "create",
    "delete",
    "users",
    "user",
    "audit",
    "login",
    "setup",
  ];
  for (const page of pages) {
    for (const state of ["normal", "problem", "empty"]) {
      for (const [width, pixels] of [
        ["wide", 1280],
        ["phone", 375],
      ] as const) {
        for (const mode of ["light", "dark"]) {
          // Draws the page, and lets the frame grow with it so that the screenshot shows all of it.
          const clip = await chrome.evaluate<object>(`(() => {
            history.replaceState(null, "", "#${mode},${width},${state},${page}");
            dispatchEvent(new HashChangeEvent("hashchange"));
            for (const element of [document.documentElement, document.body]) element.style.height = "auto";
            document.getElementById("stage").style.overflow = "visible";
            const frame = document.getElementById("frame");
            frame.firstElementChild.style.minHeight = "0";
            const { x, y, width, height } = frame.getBoundingClientRect();
            return { x, y: y + scrollY, width, height, scale: 1 };
          })()`);
          const { data } = await chrome.send("Page.captureScreenshot", {
            clip,
            captureBeyondViewport: true,
          });
          const file = `mockup-${page}-${state}-${pixels}-${mode}.png`;
          await writeFile(join(SCREENSHOTS, file), String(data), "base64");
        }
      }
    }
  }
}

const DISCOVERY = { LAN_IP: "192.168.1.10", SERVER_NAME: "nas", DISCOVERY: "all" };

await rm(SCREENSHOTS, { recursive: true, force: true });
await mkdir(SCREENSHOTS);
const chrome = await Chrome.start();
try {
  for (const method of ["Page.enable", "Network.enable", "Runtime.enable", "Log.enable"]) {
    await chrome.send(method);
  }
  // A Chrome without a window has no focus of its own. The round with Tab needs it.
  await chrome.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const [run, options] of [
    [administrator, { password: null }],
    [normal, { config: NORMAL, env: DISCOVERY }],
    [changes, { config: NORMAL }],
    [trouble, { config: NORMAL }],
    [empty, {}],
  ] as const) {
    await withWeb(async (web) => {
      const origin = await web.app.listen({ port: 0, host: "127.0.0.1" });
      await run(new Visitor(chrome, origin), web);
    }, options);
  }
  if (MOCKUP) await mockup(chrome);
} finally {
  await chrome.stop();
}

console.log(
  `${judged} pages were judged and ${forms} forms were sent. Screenshots: ${SCREENSHOTS}`,
);
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exitCode = 1;

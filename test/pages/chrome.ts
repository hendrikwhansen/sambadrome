import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

/** The Chrome or Edge that is installed on this computer. CHROME_PATH wins. */
function findChrome(): string {
  const { CHROME_PATH, PATH = "" } = process.env;
  if (CHROME_PATH) return CHROME_PATH;
  const candidates: Partial<Record<NodeJS.Platform, string[]>> = {
    win32: ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"].flatMap((name) => [
      join(process.env[name] ?? "", "Google/Chrome/Application/chrome.exe"),
      join(process.env[name] ?? "", "Microsoft/Edge/Application/msedge.exe"),
    ]),
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
  };
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
  const inPath = [...names, "microsoft-edge"].flatMap((name) =>
    PATH.split(delimiter).map((folder) => join(folder, name)),
  );
  const found = (candidates[process.platform] ?? inPath).find((file) => existsSync(file));
  if (found) return found;
  throw new Error("Chrome or Edge was not found. Install one, or set CHROME_PATH to its program.");
}

type Params = Record<string, unknown>;
interface Message {
  id?: number;
  method?: string;
  params?: Params;
  result?: Params;
  error?: { message: string };
}

/** One tab of a Chrome without a window, controlled over the Chrome DevTools Protocol. */
export class Chrome {
  readonly #process: ChildProcess;
  readonly #profile: string;
  readonly #socket: WebSocket;
  readonly #waiting = new Map<number, { resolve(result: Params): void; reject(e: Error): void }>();
  readonly #listeners = new Set<(method: string, params: Params) => void>();
  #session: string | undefined;
  #lastId = 0;

  private constructor(process: ChildProcess, profile: string, socket: WebSocket) {
    this.#process = process;
    this.#profile = profile;
    this.#socket = socket;
    socket.addEventListener("message", ({ data }) => this.#receive(JSON.parse(String(data))));
  }

  static async start(): Promise<Chrome> {
    const file = findChrome();
    const profile = await mkdtemp(join(tmpdir(), "sambadrome-pages-"));
    const child = spawn(
      file,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        // The sandbox needs rights that a CI machine may not give. Only our own pages are opened.
        ...(process.env.CI ? ["--no-sandbox"] : []),
        // With the GPU, a screenshot takes more than a second on Windows.
        "--disable-gpu",
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    const address = await new Promise<string>((resolve, reject) => {
      let text = "";
      const fail = () => reject(new Error(`${file} did not start:\n${text}`));
      setTimeout(fail, 30_000).unref();
      child.once("error", reject);
      child.once("exit", fail);
      child.stderr.on("data", (chunk) => {
        text += chunk;
        const found = /DevTools listening on (ws:\S+)/.exec(text)?.[1];
        if (found) resolve(found);
      });
    });
    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    const chrome = new Chrome(child, profile, socket);
    const { targetInfos } = (await chrome.send("Target.getTargets")) as {
      targetInfos: { targetId: string; type: string }[];
    };
    const targetId = targetInfos.find((target) => target.type === "page")?.targetId;
    const { sessionId } = await chrome.send("Target.attachToTarget", { targetId, flatten: true });
    chrome.#session = String(sessionId);
    return chrome;
  }

  #receive(message: Message): void {
    if (message.id === undefined) {
      for (const listener of this.#listeners) listener(message.method ?? "", message.params ?? {});
      return;
    }
    const waiting = this.#waiting.get(message.id);
    this.#waiting.delete(message.id);
    if (message.error) waiting?.reject(new Error(message.error.message));
    else waiting?.resolve(message.result ?? {});
  }

  /** Calls a method of the protocol, such as "Page.navigate". */
  send(method: string, params: Params = {}): Promise<Params> {
    const id = ++this.#lastId;
    this.#socket.send(JSON.stringify({ id, method, params, sessionId: this.#session }));
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
    });
  }

  /** Calls the listener with every event, such as "Log.entryAdded". */
  listen(listener: (method: string, params: Params) => void): void {
    this.#listeners.add(listener);
  }

  /** Does something that opens a page, and waits until the page is loaded. */
  async load(action: () => Promise<unknown>): Promise<void> {
    let listener = (_method: string) => {};
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the page did not load")), 15_000);
      listener = (method) => {
        if (method !== "Page.loadEventFired") return;
        clearTimeout(timer);
        resolve();
      };
    });
    this.#listeners.add(listener);
    try {
      await Promise.all([loaded, action()]);
    } finally {
      this.#listeners.delete(listener);
    }
  }

  /** Runs an expression in the page and returns its value. Also works when the page's JavaScript is off. */
  async evaluate<T>(expression: string): Promise<T> {
    const { result, exceptionDetails } = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? "the expression failed");
    }
    return result.value;
  }

  async stop(): Promise<void> {
    const exited = new Promise((resolve) => this.#process.once("exit", resolve));
    if (this.#process.exitCode === null) {
      this.#session = undefined;
      this.send("Browser.close").catch(() => {});
      await exited;
    }
    this.#socket.close();
    // Windows holds the files for a moment after the exit.
    await rm(this.#profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

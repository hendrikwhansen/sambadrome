import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.ts";
import { AdminStore } from "../../src/auth/admin-store.ts";
import { loadSessionKey } from "../../src/auth/session-key.ts";
import { SetupMode } from "../../src/auth/setup-mode.ts";
import { FileLock } from "../../src/config/lock.ts";
import { ConfigStore } from "../../src/config/store.ts";
import { readSettings } from "../../src/settings.ts";

export const PASSWORD = "correct horse battery";

export interface TestWeb {
  app: FastifyInstance;
  admin: AdminStore;
  store: ConfigStore;
  dir: string;
  /** Everything that was logged. */
  log(): string;
}

/** Runs a test against the web UI with real files in a temporary folder. */
export async function withWeb(
  run: (web: TestWeb) => Promise<void>,
  options: { env?: Record<string, string>; password?: string | null } = {},
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "posh-samba-web-"));
  try {
    const lines: string[] = [];
    const settings = readSettings(options.env ?? {});
    const admin = new AdminStore(dir, new FileLock(dir));
    if (options.password !== null) await admin.create(options.password ?? PASSWORD);
    const store = new ConfigStore(dir);
    await store.loadOrCreate();
    const setup = new SetupMode({
      admin,
      log: (line) => lines.push(`${line}\n`),
      url: settings.url,
    });
    const app = await buildApp({
      store,
      setup,
      settings,
      admin,
      sessionKey: await loadSessionKey(dir),
      log: { write: (line) => lines.push(line) },
    });
    try {
      await run({ app, store, admin, dir, log: () => lines.join("") });
    } finally {
      await app.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export interface Page {
  status: number;
  location: string | undefined;
  headers: Record<string, unknown>;
  body: string;
}

/** Sends requests like a browser: it keeps cookies, and sends the CSRF token of the last page. */
export class Browser {
  readonly #app: FastifyInstance;
  readonly #address: string;
  cookie = "";
  csrf = "";

  constructor(app: FastifyInstance, address = "192.168.1.50") {
    this.#app = app;
    this.#address = address;
  }

  get(url: string, headers: Record<string, string> = {}): Promise<Page> {
    return this.#send("GET", url, headers);
  }

  /** Sends a form. Give `_csrf` to send another token than the one from the last page. */
  post(url: string, fields: Record<string, string> = {}, headers = {}): Promise<Page> {
    const payload = new URLSearchParams({ _csrf: this.csrf, ...fields }).toString();
    const type = { "content-type": "application/x-www-form-urlencoded" };
    return this.#send("POST", url, { ...type, ...headers }, payload);
  }

  async logIn(password = PASSWORD): Promise<Page> {
    await this.get("/login");
    return this.post("/login", { password });
  }

  async #send(method: "GET" | "POST", url: string, headers: object, payload?: string) {
    const response = await this.#app.inject({
      method,
      url,
      headers: { cookie: this.cookie, ...headers },
      remoteAddress: this.#address,
      ...(payload === undefined ? {} : { payload }),
    });
    const cookie = response.cookies.at(-1);
    if (cookie)
      this.cookie = cookie.value ? `${cookie.name}=${encodeURIComponent(cookie.value)}` : "";
    const csrf = /name="_csrf" value="([^"]+)"/.exec(response.body)?.[1];
    if (csrf) this.csrf = csrf;
    return {
      status: response.statusCode,
      location: response.headers.location,
      headers: response.headers,
      body: response.body,
    };
  }
}

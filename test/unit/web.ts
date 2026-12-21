import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.ts";
import { AuditLog } from "../../src/audit/audit-log.ts";
import { AdminStore } from "../../src/auth/admin-store.ts";
import { loadSessionKey } from "../../src/auth/session-key.ts";
import { SetupMode } from "../../src/auth/setup-mode.ts";
import { FileLock } from "../../src/config/lock.ts";
import type { Config } from "../../src/config/schema.ts";
import type { ConfigStore } from "../../src/config/store.ts";
import { readSettings } from "../../src/settings.ts";
import { context, type TestContext } from "./samba/context.ts";
import { EMPTY_STATUS } from "./samba/status-sample.ts";

export const PASSWORD = "correct horse battery";

export interface TestWeb {
  app: FastifyInstance;
  admin: AdminStore;
  store: ConfigStore;
  audit: AuditLog;
  /** The service layer, with a fake smbctl. New folders get the right owner unless told otherwise. */
  service: TestContext;
  dir: string;
  /** Everything that was logged. */
  log(): string;
}

/** Runs a test against the web UI with real files in a temporary folder and a fake smbctl. */
export async function withWeb(
  run: (web: TestWeb) => Promise<void>,
  options: { env?: Record<string, string>; password?: string | null; config?: Config } = {},
): Promise<void> {
  const service = await context(options.config);
  const { dir, store } = service;
  try {
    service.output("share-mkdir", "created 1000:1000 775 ok\n");
    service.output("status", EMPTY_STATUS);
    const lines: string[] = [];
    const settings = readSettings(options.env ?? {});
    const audit = new AuditLog({
      dir,
      lock: new FileLock(dir, 10_000, "audit"),
      maxBytes: 10 * 1024 * 1024,
    });
    const admin = new AdminStore(dir, service.lock);
    if (options.password !== null) await admin.create(options.password ?? PASSWORD);
    const setup = new SetupMode({
      admin,
      log: (line) => lines.push(`${line}\n`),
      url: settings.url,
    });
    const app = await buildApp({
      service,
      setup,
      settings,
      admin,
      audit,
      sessionKey: await loadSessionKey(dir),
      log: { write: (line) => lines.push(line) },
    });
    try {
      await run({ app, store, audit, service, admin, dir, log: () => lines.join("") });
    } finally {
      await app.close();
    }
  } finally {
    await service.cleanup();
  }
}

export interface Page {
  status: number;
  location: string | undefined;
  headers: Record<string, unknown>;
  body: string;
}

/** Sends requests like a browser: it keeps cookies, and sends the hidden fields of the last page. */
export class Browser {
  readonly #app: FastifyInstance;
  readonly #address: string;
  cookie = "";
  csrf = "";
  /** The revision of config.json that the last page with a form for a change was made from. */
  revision = "";

  constructor(app: FastifyInstance, address = "192.168.1.50") {
    this.#app = app;
    this.#address = address;
  }

  get(url: string, headers: Record<string, string> = {}): Promise<Page> {
    return this.#send("GET", url, headers);
  }

  /** Sends a form. Give `_csrf` or `revision` to send another one than that of the last page. */
  post(url: string, fields: Record<string, string> = {}, headers = {}): Promise<Page> {
    const payload = new URLSearchParams({
      _csrf: this.csrf,
      revision: this.revision,
      ...fields,
    }).toString();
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
    this.revision = /name="revision" value="([^"]*)"/.exec(response.body)?.[1] ?? this.revision;
    return {
      status: response.statusCode,
      location: response.headers.location,
      headers: response.headers,
      body: response.body,
    };
  }
}

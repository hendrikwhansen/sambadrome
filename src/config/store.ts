import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { CONFIG_VERSION, type Config, configSchema, emptyConfig, formatIssues } from "./schema.ts";

/** config.json exists but cannot be used, or cannot be read or written. */
export class ConfigError extends Error {
  readonly file: string;
  readonly reason: string;

  constructor(file: string, reason: string, options?: ErrorOptions) {
    super(`${file}: ${reason}`, options);
    this.name = "ConfigError";
    this.file = file;
    this.reason = reason;
  }
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error ? String(error.code) : undefined;
}

export class ConfigStore {
  readonly file: string;
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
    this.file = join(dir, "config.json");
  }

  async load(): Promise<Config> {
    const text = await this.#read();
    if (text === undefined) {
      throw new ConfigError(this.file, "does not exist; restart the container to create it");
    }
    return this.#parse(text);
  }

  /** Only a missing file gives a new, empty configuration. An unusable file is never replaced. */
  async loadOrCreate(): Promise<Config> {
    const text = await this.#read();
    if (text !== undefined) return this.#parse(text);
    const config = emptyConfig();
    await this.save(config);
    return config;
  }

  async save(config: Config): Promise<void> {
    const result = configSchema.safeParse(config);
    if (!result.success) {
      throw new ConfigError(this.file, `refusing to write: ${formatIssues(result.error)}`);
    }
    const temporary = join(this.#dir, `.config.json.${randomUUID()}.tmp`);
    try {
      const handle = await open(temporary, "wx", 0o640);
      try {
        await handle.writeFile(`${JSON.stringify(result.data, null, 2)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.file);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw new ConfigError(this.file, `cannot be written (${errorCode(error) ?? error})`, {
        cause: error,
      });
    }
    await this.#syncDir();
  }

  async #read(): Promise<string | undefined> {
    try {
      return await readFile(this.file, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") return undefined;
      throw new ConfigError(this.file, `cannot be read (${errorCode(error) ?? error})`, {
        cause: error,
      });
    }
  }

  #parse(text: string): Config {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (error) {
      throw new ConfigError(this.file, `is not valid JSON: ${(error as Error).message}`, {
        cause: error,
      });
    }
    const version = (raw as { version?: unknown } | null)?.version;
    if (typeof version === "number" && version > CONFIG_VERSION) {
      throw new ConfigError(
        this.file,
        `has version ${version} and was written by a newer version of posh-samba (this one reads version ${CONFIG_VERSION})`,
      );
    }
    const result = configSchema.safeParse(raw);
    if (!result.success) {
      throw new ConfigError(this.file, `has invalid content: ${formatIssues(result.error)}`);
    }
    return result.data;
  }

  /** Makes the rename survive a power cut. Windows cannot sync a folder, so errors are ignored. */
  async #syncDir(): Promise<void> {
    try {
      const handle = await open(this.#dir, "r");
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch {}
  }
}

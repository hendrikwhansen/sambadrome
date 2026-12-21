import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "./atomic-file.ts";
import { CONFIG_VERSION, type Config, configSchema, emptyConfig, formatIssues } from "./schema.ts";

/** A file in /data/config exists but cannot be used, or cannot be read or written. */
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

export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error ? String(error.code) : undefined;
}

export class ConfigStore {
  readonly file: string;

  constructor(dir: string) {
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
    try {
      await writeFileAtomic(this.file, `${JSON.stringify(result.data, null, 2)}\n`, 0o640);
    } catch (error) {
      throw new ConfigError(this.file, `cannot be written (${errorCode(error) ?? error})`, {
        cause: error,
      });
    }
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
        `has version ${version} and was written by a newer version of Sambadrome (this one reads version ${CONFIG_VERSION})`,
      );
    }
    const result = configSchema.safeParse(raw);
    if (!result.success) {
      throw new ConfigError(this.file, `has invalid content: ${formatIssues(result.error)}`);
    }
    return result.data;
  }
}

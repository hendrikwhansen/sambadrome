import { execFile } from "node:child_process";
import type { User } from "../config/schema.ts";
import { plainError } from "./error-text.ts";
import type { FolderState } from "./notices.ts";

/** The exit code of smbctl when all is done, except that a client could not be disconnected. */
const NOT_DISCONNECTED = 3;

/** The exit code of smbctl status when smbd is not running. */
const NOT_RUNNING = 4;

export interface CommandResult {
  stdout: string;
  stderr: string;
}

/** Runs a command without a shell. Rejects with SmbctlError when it fails. */
export type RunCommand = (
  file: string,
  args: readonly string[],
  stdin: string,
) => Promise<CommandResult>;

export class SmbctlError extends Error {
  readonly exitCode: number | undefined;

  /** The text before it was translated to a plain message, or undefined when it was not. */
  readonly original: string | undefined;

  constructor(message: string, exitCode?: number, original?: string) {
    super(message);
    this.name = "SmbctlError";
    this.exitCode = exitCode;
    this.original = original;
  }
}

const runCommand: RunCommand = (file, args, stdin) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ stdout, stderr });
          return;
        }
        const exitCode = typeof error.code === "number" ? error.code : undefined;
        // Never error.message or error.cmd: only what smbctl itself wrote.
        const text = stderr.trim().replace(/^smbctl: /gm, "");
        reject(new SmbctlError(text || `smbctl failed (${error.code ?? error.signal})`, exitCode));
      },
    );
    child.stdin?.on("error", () => {}); // smbctl may exit before it has read everything
    child.stdin?.end(stdin);
  });

/** The s6 service smbctl listens here. It runs smbctl as root, and only for the user webui. */
const SOCKET = "/run/sambadrome-smbctl/socket";

/** The only way to the parts of Sambadrome that need root. */
export class Smbctl {
  readonly #run: RunCommand;

  constructor(run: RunCommand = runCommand) {
    this.#run = run;
  }

  /** Installs a new smb.conf and reloads smbd. Returns the lines that start with "warning: ". */
  async apply(smbConf: string): Promise<string[]> {
    const { stderr } = await this.#smbctl(["apply"], smbConf);
    return stderr.split("\n").filter((line) => line.startsWith("warning: "));
  }

  /** Recreates the Linux users. Returns warnings. */
  async syncUsers(users: readonly User[]): Promise<string[]> {
    const lines = users.map((user) => `${user.name} ${user.enabled ? "enabled" : "disabled"}\n`);
    const { stderr } = await this.#smbctl(["sync-users"], lines.join(""));
    return stderr.split("\n").filter((line) => line !== "");
  }

  async userAdd(name: string, password: string): Promise<void> {
    await this.#smbctl(["user-add", name], `${password}\n`);
  }

  async userPasswd(name: string, password: string): Promise<void> {
    await this.#smbctl(["user-passwd", name], `${password}\n`);
  }

  async userEnable(name: string): Promise<void> {
    await this.#smbctl(["user-enable", name]);
  }

  async userDisable(name: string): Promise<void> {
    await this.#smbctl(["user-disable", name]);
  }

  /** Closes the user's connections. False when a client could not be disconnected. */
  userDisconnect(name: string): Promise<boolean> {
    return this.#disconnect(["user-disconnect", name]);
  }

  /** Deletes the password and the account. False when a client could not be disconnected. */
  userDel(name: string): Promise<boolean> {
    return this.#disconnect(["user-del", name]);
  }

  /** Creates the folder of a share in a storage, or reports the one that exists. */
  async shareMkdir(storage: string, path: string): Promise<FolderState> {
    const { stdout } = await this.#smbctl(["share-mkdir", storage, path]);
    const match = /^(created|exists) (\d+):(\d+) ([0-7]+) (ok|no-access)$/.exec(stdout.trim());
    if (match === null) throw new SmbctlError(`unexpected answer from share-mkdir: ${stdout}`);
    const [, result, uid, gid, mode = "", access] = match;
    return {
      created: result === "created",
      uid: Number(uid),
      gid: Number(gid),
      mode,
      usable: access === "ok",
    };
  }

  /** Closes every connection to the share. False when that failed. */
  shareDisconnect(name: string): Promise<boolean> {
    return this.#disconnect(["share-disconnect", name]);
  }

  /**
   * Renames a folder of a storage within its parent folder, so that sharePurge can delete it. A new
   * share can use the old name at once. Returns the new path, or undefined when there is no folder.
   */
  async shareSetAside(storage: string, path: string): Promise<string | undefined> {
    const { stdout } = await this.#smbctl(["share-setaside", storage, path]);
    const setAside = stdout.replace(/\n$/, "");
    if (setAside === "") return undefined;
    if (!/(^|\/)\.sambadrome-deleting-[A-Za-z0-9]{6}$/.test(setAside)) {
      throw new SmbctlError(`unexpected answer from share-setaside: ${stdout}`);
    }
    return setAside;
  }

  /** Deletes a folder that was set aside, with everything in it. May take long. */
  async sharePurge(storage: string, setAside: string): Promise<void> {
    await this.#smbctl(["share-purge", storage, setAside]);
  }

  /** The answer of smbstatus as JSON, or undefined when smbd is not running. */
  async status(): Promise<string | undefined> {
    try {
      return (await this.#smbctl(["status"])).stdout;
    } catch (error) {
      if (error instanceof SmbctlError && error.exitCode === NOT_RUNNING) return undefined;
      throw error;
    }
  }

  async #disconnect(args: readonly string[]): Promise<boolean> {
    try {
      await this.#smbctl(args);
      return true;
    } catch (error) {
      if (error instanceof SmbctlError && error.exitCode === NOT_DISCONNECTED) return false;
      throw error;
    }
  }

  async #smbctl(args: readonly string[], stdin = ""): Promise<CommandResult> {
    try {
      return await this.#run("s6-sudo", ["-e", SOCKET, ...args], stdin);
    } catch (error) {
      if (!(error instanceof SmbctlError)) throw error;
      const plain = plainError(error.message);
      if (plain === undefined) throw error;
      throw new SmbctlError(plain, error.exitCode, error.message);
    }
  }
}

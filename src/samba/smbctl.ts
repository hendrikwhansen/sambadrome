import { execFile } from "node:child_process";
import type { User } from "../config/schema.ts";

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

  constructor(message: string, exitCode?: number) {
    super(message);
    this.name = "SmbctlError";
    this.exitCode = exitCode;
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

/** The only way to the parts of posh-samba that need root. */
export class Smbctl {
  readonly #run: RunCommand;

  constructor(run: RunCommand = runCommand) {
    this.#run = run;
  }

  /** Installs a new smb.conf and reloads smbd. */
  async apply(smbConf: string): Promise<void> {
    await this.#smbctl(["apply"], smbConf);
  }

  /** Recreates the Linux users. Returns warnings. */
  async syncUsers(users: readonly User[]): Promise<string[]> {
    const lines = users.map((user) => `${user.name} ${user.enabled ? "enabled" : "disabled"}\n`);
    const { stderr } = await this.#smbctl(["sync-users"], lines.join(""));
    return stderr.split("\n").filter((line) => line !== "");
  }

  #smbctl(args: readonly string[], stdin = ""): Promise<CommandResult> {
    return this.#run("sudo", ["-n", "/usr/local/bin/smbctl", ...args], stdin);
  }
}

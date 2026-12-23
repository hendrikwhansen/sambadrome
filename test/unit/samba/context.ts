import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileLock } from "../../../src/config/lock.ts";
import { type Config, emptyConfig } from "../../../src/config/schema.ts";
import { ConfigStore } from "../../../src/config/store.ts";
import { type RunCommand, Smbctl, SmbctlError } from "../../../src/samba/smbctl.ts";
import type { ServiceContext } from "../../../src/samba/transaction.ts";

export interface Call {
  /** The smbctl command, such as "user-add". */
  command: string;
  args: readonly string[];
  stdin: string;
}

export interface TestContext extends ServiceContext {
  /** The folder of the storage "shares". */
  sharesDir: string;
  calls: Call[];
  dir: string;
  /** The commands in the order they were called. */
  commands(): string[];
  /** Makes the next calls of a command fail with this exit code. */
  fail(command: string, exitCode: number, message?: string): void;
  /** Lets a command work again after fail(). */
  succeed(command: string): void;
  /** Sets what a command writes to stdout. */
  output(command: string, stdout: string): void;
  /** Sets what a command writes to stderr when it succeeds. */
  warn(command: string, stderr: string): void;
  cleanup(): Promise<void>;
}

/** The configuration without its revision, for changes that are undone with a new revision. */
export function content({ revision: _, ...rest }: Config): Omit<Config, "revision"> {
  return rest;
}

/** A ServiceContext with a real store and lock in a temporary folder, and a fake smbctl. */
export async function context(initial: Config = emptyConfig()): Promise<TestContext> {
  const dir = await mkdtemp(join(tmpdir(), "sambadrome-svc-"));
  const store = new ConfigStore(dir);
  await store.save(initial);
  const calls: Call[] = [];
  const failures = new Map<string, { exitCode: number; message: string }>();
  const outputs = new Map<string, string>();
  const errors = new Map<string, string>();
  const run: RunCommand = async (_file, args, stdin) => {
    const command = args[2] ?? "";
    calls.push({ command, args: args.slice(2), stdin });
    const failure = failures.get(command);
    if (failure !== undefined) throw new SmbctlError(failure.message, failure.exitCode);
    return { stdout: outputs.get(command) ?? "", stderr: errors.get(command) ?? "" };
  };
  return {
    store,
    smbctl: new Smbctl(run),
    lock: new FileLock(dir),
    owner: { uid: 1000, gid: 1000 },
    lanAddress: undefined,
    storages: [{ name: "shares", dir: join(dir, "shares") }],
    sharesDir: join(dir, "shares"),
    freeBytes: async () => 10 ** 15,
    mountPoints: async () => [],
    folderMissing: async () => false,
    calls,
    dir,
    commands: () => calls.map((call) => call.command),
    fail: (command, exitCode, message = `${command} failed`) => {
      failures.set(command, { exitCode, message });
    },
    succeed: (command) => {
      failures.delete(command);
    },
    output: (command, stdout) => {
      outputs.set(command, stdout);
    },
    warn: (command, stderr) => {
      errors.set(command, stderr);
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

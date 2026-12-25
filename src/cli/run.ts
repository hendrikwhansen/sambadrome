import { parseArgs } from "node:util";
import type { AuditLog } from "../audit/audit-log.ts";
import {
  type AuditWhat,
  auditFailed,
  CLI,
  failureOf,
  reachedSamba,
  writeEntry,
} from "../audit/record.ts";
import type { AdminStore } from "../auth/admin-store.ts";
import { type AccessLevel, typedLimitSchema } from "../config/schema.ts";
import { detailOf, messageOf, ServiceError } from "../errors.ts";
import type { Notice } from "../samba/notices.ts";
import {
  addShare,
  deletedMessage,
  deleteShare,
  editShare,
  filesOutcome,
  grantAccess,
  revokeAccess,
  type TimeMachineInput,
} from "../samba/shares.ts";
import { readStatus } from "../samba/status.ts";
import {
  freeSpaceIn,
  listStorages,
  type StorageState,
  storageProblems,
} from "../samba/storages.ts";
import type { ServiceContext } from "../samba/transaction.ts";
import { addUser, changePassword, deleteUser, setUserEnabled } from "../samba/users.ts";
import { noticeText, shareTable, statusText, storageTable, userTable } from "./output.ts";

export interface CliContext {
  admin: AdminStore;
  /** Where every change is recorded. */
  audit: AuditLog;
  service: ServiceContext;
  readPassword: () => Promise<string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

class UsageError extends Error {}

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  path: { type: "string" },
  storage: { type: "string" },
  comment: { type: "string" },
  hidden: { type: "boolean" },
  visible: { type: "boolean" },
  "read-only": { type: "boolean" },
  writable: { type: "boolean" },
  "time-machine": { type: "string" },
  "delete-files": { type: "boolean" },
} as const;

type Options = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

interface Command {
  usage: string;
  summary: string;
  arguments: number;
  options: readonly (keyof typeof OPTIONS)[];
  run: (ctx: CliContext, args: string[], options: Options) => Promise<void>;
}

/** Turns a pair of switches such as --hidden and --visible into true, false or undefined. */
function either(options: Options, yes: keyof Options, no: keyof Options): boolean | undefined {
  if (options[yes] && options[no]) throw new UsageError(`--${yes} and --${no} exclude each other`);
  return options[yes] ? true : options[no] ? false : undefined;
}

/** The value of --time-machine: a limit in GB, no-limit or off. */
function timeMachineOption(value: string | undefined): TimeMachineInput | undefined {
  if (value === undefined) return undefined;
  if (value === "off") return false;
  if (value === "no-limit") return {};
  // Checked here, so that the message also names the two words.
  if (!typedLimitSchema.safeParse(value).success) {
    throw new ServiceError(
      "invalid",
      "the limit must be a whole number of GB from 1 to 1000000, or no-limit or off",
      { field: "timeMachineGB" },
    );
  }
  return { limitGB: value };
}

async function change(
  ctx: CliContext,
  action: Promise<Notice[]>,
  done: string | ((notices: Notice[]) => string),
  what: AuditWhat,
  /** Adds to the audit entry of a change that was made what only its notices tell. */
  made: (notices: Notice[]) => Partial<AuditWhat> = () => ({}),
): Promise<void> {
  let notices: Notice[];
  try {
    notices = await action;
  } catch (error) {
    // The command still fails with its own error. A failed write only adds a warning.
    if (reachedSamba(error)) {
      const reason = await writeEntry(ctx.audit, CLI, what, failureOf(error));
      if (reason !== undefined) warnAudit(ctx, reason);
    }
    throw error;
  }
  ctx.stdout(typeof done === "string" ? done : done(notices));
  for (const notice of notices) ctx.stderr(`${notice.level}: ${noticeText(notice)}`);
  const reason = await writeEntry(ctx.audit, CLI, { ...what, ...made(notices) });
  if (reason !== undefined) warnAudit(ctx, reason);
}

function warnAudit(ctx: CliContext, reason: string): void {
  const notice = auditFailed(reason);
  ctx.stderr(`${notice.level}: ${noticeText(notice)}`);
}

function warnStorages(ctx: CliContext, storages: readonly StorageState[]): void {
  for (const problem of storageProblems(storages)) ctx.stderr(`warning: ${problem}`);
}

const COMMANDS: Record<string, Command> = {
  "user list": {
    usage: "",
    summary: "List the users",
    arguments: 0,
    options: [],
    run: async (ctx) => ctx.stdout(userTable(await ctx.service.store.load())),
  },
  "user add": {
    usage: "<name>",
    summary: "Create a user. Asks for the password, or reads it from stdin",
    arguments: 1,
    options: [],
    run: async (ctx, [name = ""]) => {
      const password = await ctx.readPassword();
      await change(ctx, addUser(ctx.service, { name, password }), `User '${name}' was created.`, {
        action: "user.add",
        target: name,
      });
    },
  },
  "user passwd": {
    usage: "<name>",
    summary: "Change a user's password and disconnect the user",
    arguments: 1,
    options: [],
    run: async (ctx, [name = ""]) => {
      const password = await ctx.readPassword();
      await change(
        ctx,
        changePassword(ctx.service, { name, password }),
        `The password of '${name}' was changed.`,
        { action: "user.passwd", target: name },
      );
    },
  },
  "user enable": {
    usage: "<name>",
    summary: "Let a disabled user log in again",
    arguments: 1,
    options: [],
    run: (ctx, [name = ""]) =>
      change(
        ctx,
        setUserEnabled(ctx.service, { name, enabled: true }),
        `User '${name}' is enabled.`,
        { action: "user.enable", target: name },
      ),
  },
  "user disable": {
    usage: "<name>",
    summary: "Keep a user from logging in, and disconnect the user",
    arguments: 1,
    options: [],
    run: (ctx, [name = ""]) =>
      change(
        ctx,
        setUserEnabled(ctx.service, { name, enabled: false }),
        `User '${name}' is disabled.`,
        { action: "user.disable", target: name },
      ),
  },
  "user del": {
    usage: "<name>",
    summary: "Delete a user and the user's access to every share",
    arguments: 1,
    options: [],
    run: (ctx, [name = ""]) =>
      change(ctx, deleteUser(ctx.service, { name }), `User '${name}' was deleted.`, {
        action: "user.del",
        target: name,
      }),
  },
  "share list": {
    usage: "",
    summary: "List the shares and who has access",
    arguments: 0,
    options: [],
    run: async (ctx) => {
      const config = await ctx.service.store.load();
      ctx.stdout(shareTable(config, await listStorages(ctx.service, config)));
    },
  },
  "share add": {
    usage:
      "<name> [--path <folder>] [--storage <name>] [--comment <text>] [--hidden] [--read-only] [--time-machine <GB>|no-limit|off]",
    summary:
      "Create a share. The folder is relative to the storage and defaults to the name. --storage is required when there are several (see 'storage list'). With --time-machine a Mac can also back up to the share with Time Machine. With a limit in GB, every client sees a disk of that size, and only the backups count. With no-limit, backups can fill the disk",
    arguments: 1,
    options: ["path", "storage", "comment", "hidden", "read-only", "time-machine"],
    run: (ctx, [name = ""], options) =>
      change(
        ctx,
        addShare(ctx.service, {
          name,
          path: options.path,
          storage: options.storage,
          comment: options.comment,
          browseable: !options.hidden,
          readOnly: options["read-only"],
          timeMachine: timeMachineOption(options["time-machine"]),
        }),
        `Share '${name}' was created. Give users access with 'sambadrome access grant'.`,
        { action: "share.add", target: name },
      ),
  },
  "share edit": {
    usage:
      "<name> [--comment <text>] [--hidden | --visible] [--read-only | --writable] [--time-machine <GB>|no-limit|off]",
    summary:
      "Change a share. Its name and folder cannot be changed. --time-machine turns Time Machine on, with a limit in GB or with no-limit, changes the limit, or turns it off. Turning it off keeps all files, but closes all connections to the share and interrupts a running backup",
    arguments: 1,
    options: ["comment", "hidden", "visible", "read-only", "writable", "time-machine"],
    run: async (ctx, [name = ""], options) => {
      const edit = {
        comment: options.comment,
        browseable: either(options, "visible", "hidden"),
        readOnly: either(options, "read-only", "writable"),
        timeMachine: timeMachineOption(options["time-machine"]),
      };
      if (Object.values(edit).every((value) => value === undefined)) {
        throw new UsageError("nothing to change");
      }
      await change(ctx, editShare(ctx.service, { name, ...edit }), `Share '${name}' was changed.`, {
        action: "share.edit",
        target: name,
      });
    },
  },
  "share del": {
    usage: "<name> [--delete-files]",
    summary:
      "Delete a share. The folder and its files are kept, unless --delete-files is given: it deletes them too, which cannot be undone",
    arguments: 1,
    options: ["delete-files"],
    run: (ctx, [name = ""], options) => {
      const deleteFiles = options["delete-files"] === true;
      const files = (notices: Notice[]) => (deleteFiles ? filesOutcome(notices) : "kept");
      const what = { action: "share.del", target: name } as const;
      // Written before the slow deletion: an interrupted command would otherwise leave no line.
      const beforePurge = async () => {
        const reason = await writeEntry(ctx.audit, CLI, { ...what, files: "deleting" });
        if (reason !== undefined) warnAudit(ctx, reason);
      };
      return change(
        ctx,
        deleteShare(ctx.service, { name, deleteFiles, beforePurge }),
        (notices) => deletedMessage(name, files(notices)),
        what,
        (notices) => ({ files: files(notices) }),
      );
    },
  },
  "storage list": {
    usage: "",
    summary: "List the storages, their free space and the number of shares",
    arguments: 0,
    options: [],
    run: async (ctx) => {
      const config = await ctx.service.store.load();
      const storages = await listStorages(ctx.service, config);
      const rows = await Promise.all(
        storages.map(async (storage) => ({
          ...storage,
          free: await freeSpaceIn(ctx.service, storage.name),
        })),
      );
      ctx.stdout(storageTable(rows));
      warnStorages(ctx, storages);
    },
  },
  "access grant": {
    usage: "<share> <user> r|rw",
    summary: "Let a user read (r) or read and write (rw), or change the level",
    arguments: 3,
    options: [],
    run: (ctx, [share = "", user = "", level = ""]) =>
      change(
        ctx,
        grantAccess(ctx.service, { share, user, level: level as AccessLevel }),
        `User '${user}' has '${level}' access to '${share}'.`,
        // The service layer refuses everything but r and rw.
        { action: "access.grant", target: `${share}/${user}`, level: level as AccessLevel },
      ),
  },
  "access revoke": {
    usage: "<share> <user>",
    summary: "Remove a user's access to a share, and disconnect the user",
    arguments: 2,
    options: [],
    run: (ctx, [share = "", user = ""]) =>
      change(
        ctx,
        revokeAccess(ctx.service, { share, user }),
        `User '${user}' has no access to '${share}'.`,
        { action: "access.revoke", target: `${share}/${user}` },
      ),
  },
  status: {
    usage: "",
    summary: "Show whether smbd is running, who is connected and which files are open",
    arguments: 0,
    options: [],
    run: async (ctx) => {
      const config = await ctx.service.store.load();
      // Before smbd is asked, so that it is also said when smbd does not run.
      warnStorages(ctx, await listStorages(ctx.service, config));
      const status = await readStatus(ctx.service.smbctl, config);
      if (!status.running) {
        throw new Error(
          "smbd is not running. Look in the container's log for the reason, or restart the container",
        );
      }
      ctx.stdout(statusText(status));
    },
  },
  "reset-admin": {
    usage: "",
    summary: "Delete the web UI's admin password, log out everyone and start the setup again",
    arguments: 0,
    options: [],
    run: async (ctx) => {
      const what = { action: "admin.reset", target: "admin" } as const;
      let removed: boolean;
      try {
        removed = await ctx.admin.remove();
      } catch (error) {
        const reason = await writeEntry(ctx.audit, CLI, what, failureOf(error));
        if (reason !== undefined) warnAudit(ctx, reason);
        throw error;
      }
      ctx.stdout(
        `${removed ? "The admin password was deleted." : "There is no admin password."} Open the web UI to set a new one. The setup token is in the container's log.`,
      );
      const reason = await writeEntry(ctx.audit, CLI, what);
      if (reason !== undefined) warnAudit(ctx, reason);
    },
  },
};

const usageLine = (name: string, command: Command): string =>
  `sambadrome ${name} ${command.usage}`.trimEnd();

function help(group = ""): string {
  const lines = Object.entries(COMMANDS)
    .filter(([name]) => name.startsWith(group))
    .map(([name, command]) => `  ${usageLine(name, command)}\n      ${command.summary}`);
  return ["Usage:", ...lines].join("\n");
}

/** Runs one command and returns the exit code: 0 done, 1 failed, 2 wrong usage. */
export async function run(argv: readonly string[], ctx: CliContext): Promise<number> {
  // Every command is two words, except reset-admin and status.
  const words = ["reset-admin", "status"].includes(argv[0] ?? "") ? 1 : 2;
  const name = argv.slice(0, words).join(" ");
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (command === undefined) {
    const group = ["user", "share", "access", "storage"].find((candidate) => candidate === argv[0]);
    const asked = argv.length > 0 && ["-h", "--help", "help"].includes(argv.at(-1) ?? "");
    if (asked) ctx.stdout(help(group));
    else ctx.stderr(`${argv.length > 0 ? `error: unknown command '${name}'\n` : ""}${help(group)}`);
    return asked ? 0 : 2;
  }
  try {
    const { values, positionals } = parse(argv.slice(words), command);
    if (values.help) {
      ctx.stdout(`Usage: ${usageLine(name, command)}\n${command.summary}.`);
      return 0;
    }
    if (positionals.length !== command.arguments) throw new UsageError("wrong number of arguments");
    await command.run(ctx, positionals, values);
    return 0;
  } catch (error) {
    ctx.stderr(`error: ${messageOf(error)}`);
    for (const line of (detailOf(error) ?? "").split("\n")) {
      if (line.trim() !== "") ctx.stderr(`detail: ${line}`);
    }
    if (!(error instanceof UsageError)) return 1;
    ctx.stderr(`Usage: ${usageLine(name, command)}`);
    return 2;
  }
}

function parse(args: string[], command: Command) {
  try {
    const parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true });
    for (const option of Object.keys(parsed.values) as (keyof typeof OPTIONS)[]) {
      if (option !== "help" && !command.options.includes(option)) {
        throw new Error(`unknown option '--${option}'`);
      }
    }
    return parsed;
  } catch (error) {
    throw new UsageError(messageOf(error));
  }
}

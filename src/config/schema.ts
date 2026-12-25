import { z } from "zod";

/** The newest config.json version this code can read and write. */
export const CONFIG_VERSION = 1;

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
// Also the characters that musl counts as control characters, so that smbctl and Node agree.
export const CONTROL_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}\uFFF9-\uFFFB]/u;

export const RESERVED_SHARE_NAMES: readonly string[] = [
  "global",
  "homes",
  "printers",
  "print$",
  "ipc$",
  "admin$",
];

/** The system accounts in the image. smbctl also refuses every account it did not create. */
export const RESERVED_USER_NAMES: readonly string[] = [
  "root",
  "bin",
  "daemon",
  "lp",
  "sync",
  "shutdown",
  "halt",
  "mail",
  "news",
  "uucp",
  "cron",
  "ftp",
  "sshd",
  "games",
  "ntp",
  "guest",
  "nobody",
  "catchlog",
  "wsdd",
  "avahi",
  "webui",
  "shareowner",
];

/** SMB treats names that differ only in case as the same name. */
export function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function nameSchema(reserved: readonly string[]) {
  return z
    .string()
    .regex(
      NAME_PATTERN,
      "must be 1 to 32 letters (A-Z), digits, '-' or '_', and start with a letter or digit",
    )
    .refine((name) => !reserved.includes(name.toLowerCase()), "is a reserved name");
}

export const shareNameSchema = nameSchema(RESERVED_SHARE_NAMES);
export const userNameSchema = nameSchema(RESERVED_USER_NAMES);

/** The name of a storage: a place for the folders of shares. No name is reserved for Samba here. */
export const storageNameSchema = nameSchema([]);

/** The storage at /shares. A share without the field "storage" is in it. */
export const DEFAULT_STORAGE = "shares";

/** Where a storage is mounted in the container. */
export const storageFolder = (name: string): string =>
  name === DEFAULT_STORAGE ? "/shares" : `/storage/${name}`;

function sharePathProblem(path: string): string | undefined {
  if (path === "") return "must not be empty";
  if (!path.isWellFormed() || CONTROL_CHARACTERS.test(path)) {
    return "must not contain control characters";
  }
  if (/[%"\\:*?<>|]/.test(path)) return 'must not contain any of % " \\ : * ? < > |';
  if (Buffer.byteLength(path) > 1024) return "must be at most 1024 bytes";
  if (path.startsWith("/"))
    return "must be relative to the storage, such as /shares, without a leading /";
  for (const part of path.split("/")) {
    if (part === "") return "must not end with / or contain //";
    if (part === "." || part === "..") return "must not contain . or .. as a folder name";
    if (part !== part.trim()) return "must not have spaces at the start or end of a folder name";
    if (Buffer.byteLength(part) > 255) return "must have folder names of at most 255 bytes";
  }
  return undefined;
}

export const sharePathSchema = z.string().superRefine((path, ctx) => {
  const message = sharePathProblem(path);
  if (message !== undefined) ctx.addIssue({ code: "custom", message });
});

export const commentSchema = z
  .string()
  .trim()
  .refine((text) => [...text].length <= 128, "must be at most 128 characters")
  .refine(
    (text) => text.isWellFormed() && !CONTROL_CHARACTERS.test(text),
    "must not contain line breaks or other control characters",
  )
  .refine((text) => !/[%"\\]/.test(text), 'must not contain any of % " \\');

const LIMIT_RULE = "must be a whole number of GB from 1 to 1000000";

/** The limit of a Time Machine share in GB (1000³ bytes). The upper end only stops typing mistakes. */
export const timeMachineLimitSchema = z
  .int(LIMIT_RULE)
  .min(1, LIMIT_RULE)
  .max(1_000_000, LIMIT_RULE);

/** The same limit as text, from a form or the command line. */
export const typedLimitSchema = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{0,6}$/, LIMIT_RULE)
  .transform(Number)
  .pipe(timeMachineLimitSchema);

export const accessLevelSchema = z.enum(["r", "rw"], "must be r or rw");

const accessEntrySchema = z.strictObject({ user: userNameSchema, level: accessLevelSchema });

const shareSchema = z.strictObject({
  name: shareNameSchema,
  path: sharePathSchema,
  /**
   * The storage that the folder is in. Left out, it is "shares". An older Sambadrome refuses a file
   * with the field.
   */
  storage: storageNameSchema.optional(),
  comment: commentSchema,
  browseable: z.boolean(),
  readOnly: z.boolean(),
  access: z.array(accessEntrySchema),
  /**
   * Only in a Time Machine share without a limit: Time Machine is on. An older Sambadrome refuses a
   * file with it.
   */
  timeMachine: z.literal(true).optional(),
  /** Only in a Time Machine share with a limit. An older Sambadrome refuses a file with it. */
  timeMachineGB: timeMachineLimitSchema.optional(),
});

const userSchema = z.strictObject({
  name: userNameSchema,
  enabled: z.boolean(),
  createdAt: z.iso.datetime(),
});

export type AccessLevel = z.infer<typeof accessLevelSchema>;
export type AccessEntry = z.infer<typeof accessEntrySchema>;
export type Share = z.infer<typeof shareSchema>;
export type User = z.infer<typeof userSchema>;

/** Whether a share is for Time Machine, with or without a limit. */
export const isTimeMachine = (share: Pick<Share, "timeMachine" | "timeMachineGB">): boolean =>
  share.timeMachine !== undefined || share.timeMachineGB !== undefined;

/** Samba reads several spaces in a row as one. */
const sambaPath = (path: string): string => `${path.replace(/ +/g, " ")}/`;

/** Whether two folders of shares are the same, or one is inside the other, as Samba reads them. */
export function foldersOverlap(a: string, b: string): boolean {
  const first = sambaPath(a);
  const second = sambaPath(b);
  return first.startsWith(second) || second.startsWith(first);
}

/** The name of the storage that a share is in. */
export const storageOf = (share: Pick<Share, "storage">): string =>
  share.storage ?? DEFAULT_STORAGE;

/** The folder of a share as it is shown, and as it is in smb.conf. */
export const shareFolder = (share: Pick<Share, "storage" | "path">): string =>
  `${storageFolder(storageOf(share))}/${share.path}`;

/** foldersOverlap for two shares. Folders in different storages have nothing in common. */
export const shareFoldersOverlap = (a: Share, b: Share): boolean =>
  storageOf(a) === storageOf(b) && foldersOverlap(a.path, b.path);

/**
 * Why a share cannot have its folder because of another share, or undefined. A Time Machine share
 * has its folder for itself: others could change the backup, and other files are not counted.
 */
export function folderProblem(share: Share, others: readonly Share[]): string | undefined {
  const other = others.find((candidate) => {
    if (!isTimeMachine(share) && !isTimeMachine(candidate)) return false;
    return shareFoldersOverlap(share, candidate);
  });
  if (other === undefined) return undefined;
  const { name } = isTimeMachine(other) ? other : share;
  return `must not be the folder of the share '${other.name}' (${shareFolder(other)}), or inside or above it, because '${name}' is a Time Machine share`;
}

export const configSchema = z
  .strictObject({
    version: z.literal(CONFIG_VERSION),
    /** Goes up with every change. A file from before it was added has none. */
    revision: z.int().min(0).default(0),
    shares: z.array(shareSchema),
    users: z.array(userSchema),
  })
  .superRefine((config, ctx) => {
    const checkUnique = (names: string[], path: (index: number) => PropertyKey[]): void => {
      const seen = new Set<string>();
      for (const [index, name] of names.entries()) {
        const key = name.toLowerCase();
        if (seen.has(key)) {
          ctx.addIssue({
            code: "custom",
            path: path(index),
            message: `'${name}' is used more than once`,
          });
        }
        seen.add(key);
      }
    };
    checkUnique(
      config.users.map((user) => user.name),
      (index) => ["users", index, "name"],
    );
    checkUnique(
      config.shares.map((share) => share.name),
      (index) => ["shares", index, "name"],
    );
    const userNames = new Set(config.users.map((user) => user.name));
    for (const [shareIndex, share] of config.shares.entries()) {
      if (share.timeMachine !== undefined && share.timeMachineGB !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["shares", shareIndex, "timeMachine"],
          message: "must be left out when there is a limit (timeMachineGB)",
        });
      }
      if (isTimeMachine(share) && share.readOnly) {
        ctx.addIssue({
          code: "custom",
          path: ["shares", shareIndex, "readOnly"],
          message: "a Time Machine share cannot be read-only",
        });
      }
      // Against the shares before it, so that each pair is reported once.
      const problem = folderProblem(share, config.shares.slice(0, shareIndex));
      if (problem !== undefined) {
        ctx.addIssue({ code: "custom", path: ["shares", shareIndex, "path"], message: problem });
      }
      const path = (index: number) => ["shares", shareIndex, "access", index, "user"];
      checkUnique(
        share.access.map((entry) => entry.user),
        path,
      );
      for (const [index, entry] of share.access.entries()) {
        if (!userNames.has(entry.user)) {
          ctx.addIssue({
            code: "custom",
            path: path(index),
            message: `user '${entry.user}' does not exist`,
          });
        }
      }
    }
  });

export type Config = z.infer<typeof configSchema>;

export function emptyConfig(): Config {
  return { version: CONFIG_VERSION, revision: 0, shares: [], users: [] };
}

/** "shares[0].path: must not be empty; users[1].name: is a reserved name" */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path
        .map((part, index) =>
          typeof part === "number" ? `[${part}]` : `${index === 0 ? "" : "."}${String(part)}`,
        )
        .join("");
      return path === "" ? issue.message : `${path}: ${issue.message}`;
    })
    .join("; ");
}

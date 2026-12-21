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

function sharePathProblem(path: string): string | undefined {
  if (path === "") return "must not be empty";
  if (!path.isWellFormed() || CONTROL_CHARACTERS.test(path)) {
    return "must not contain control characters";
  }
  if (/[%"\\:*?<>|]/.test(path)) return 'must not contain any of % " \\ : * ? < > |';
  if (Buffer.byteLength(path) > 1024) return "must be at most 1024 bytes";
  if (path.startsWith("/")) return "must be relative to /shares, without a leading /";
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

export const accessLevelSchema = z.enum(["r", "rw"], "must be r or rw");

const accessEntrySchema = z.strictObject({ user: userNameSchema, level: accessLevelSchema });

const shareSchema = z.strictObject({
  name: shareNameSchema,
  path: sharePathSchema,
  comment: commentSchema,
  browseable: z.boolean(),
  readOnly: z.boolean(),
  access: z.array(accessEntrySchema),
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

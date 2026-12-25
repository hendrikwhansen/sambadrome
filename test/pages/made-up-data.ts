import type { NewAuditEntry } from "../../src/audit/audit-log.ts";
import type { Config } from "../../src/config/schema.ts";

const createdAt = "2026-12-18T10:00:00Z";

/** Names as long as they can be, which a phone has to show too. */
export const LONG_SHARE = "Photos-from-the-old-computer-201";
export const LONG_USER = "television-in-the-living-room-01";
const LONG_PATH = "media/a-folder-name-without-any-spaces-that-is-much-wider-than-a-phone/2019";
const LONG_COMMENT = `${"Pictures from holidays and birthdays, ".repeat(3)}and more.`;

export const NORMAL: Config = {
  version: 1,
  revision: 4,
  shares: [
    {
      name: "Data",
      path: "data",
      comment: "Shared files",
      browseable: true,
      readOnly: false,
      access: [
        { user: "alice", level: "rw" },
        { user: "tv", level: "r" },
        { user: LONG_USER, level: "rw" },
      ],
    },
    {
      name: "Films",
      path: "media/films",
      comment: "",
      browseable: true,
      readOnly: true,
      access: [{ user: "tv", level: "rw" }],
    },
    {
      name: LONG_SHARE,
      path: LONG_PATH,
      comment: LONG_COMMENT,
      browseable: false,
      readOnly: true,
      access: [{ user: LONG_USER, level: "r" }],
    },
    {
      name: "Mac",
      path: "mac",
      comment: "",
      browseable: true,
      readOnly: false,
      timeMachineGB: 500,
      access: [{ user: "alice", level: "rw" }],
    },
    {
      name: "Laptops",
      path: "laptops",
      comment: "",
      browseable: true,
      readOnly: false,
      timeMachine: true,
      access: [{ user: "alice", level: "rw" }],
    },
    { name: "Backup", path: "backup", comment: "", browseable: false, readOnly: false, access: [] },
  ],
  users: [
    { name: "alice", enabled: true, createdAt },
    { name: "bob", enabled: true, createdAt },
    { name: "tv", enabled: false, createdAt },
    { name: LONG_USER, enabled: true, createdAt },
  ],
};

/** The answer of smbstatus --json when these users have a file open on these shares. */
export function status(...clients: { user: string; share: string; file: string }[]): string {
  const sessions: Record<string, object> = {};
  const tcons: Record<string, object> = {};
  const open_files: Record<string, object> = {};
  for (const [i, { user, share, file }] of clients.entries()) {
    const id = String(i + 1);
    const server_id = { pid: id };
    const encryption =
      i % 2 === 0 ? { cipher: "-", degree: "none" } : { cipher: "AES-128-GCM", degree: "full" };
    sessions[id] = {
      session_id: id,
      server_id,
      username: user,
      remote_machine: `192.168.1.${20 + i}`,
      session_dialect: "SMB3_11",
      encryption,
    };
    const connected_at = "2026-12-21T13:03:05+00:00";
    tcons[id] = { service: share, session_id: id, server_id, connected_at, encryption };
    const path = NORMAL.shares.find((candidate) => candidate.name === share)?.path;
    open_files[`/shares/${path}/${file}`] = {
      service_path: `/shares/${path}`,
      filename: file,
      opens: { [`${id}/1`]: { server_id } },
    };
  }
  return JSON.stringify({ version: "4.23.14", sessions, tcons, open_files });
}

const web = { actor: "admin", source: "web", address: "192.168.1.20" } as const;

/** Entries of every kind for the audit log. */
export const AUDIT: NewAuditEntry[] = [
  {
    ...web,
    action: "access.grant",
    target: `${LONG_SHARE}/${LONG_USER}`,
    level: "rw",
    result: "ok",
  },
  { actor: "cli", source: "cli", action: "user.add", target: "bob", result: "ok" },
  { ...web, action: "share.del", target: LONG_SHARE, files: "partly", result: "ok" },
  { ...web, action: "share.del", target: LONG_SHARE, files: "deleting", result: "ok" },
  { ...web, action: "login", target: "admin", result: "failed", error: "wrong password" },
  {
    ...web,
    action: "share.edit",
    target: "Films",
    result: "failed",
    error: "Samba's configuration check (testparm) refused the new smb.conf",
    original: `testparm rejected smb.conf: ${"a long line of text from Samba, ".repeat(4)}`,
  },
];

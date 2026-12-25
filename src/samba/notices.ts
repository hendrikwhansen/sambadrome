import { shareFolder, storageFolder, storageOf } from "../config/schema.ts";

export interface FolderState {
  created: boolean;
  uid: number;
  gid: number;
  /** Octal, such as "755". */
  mode: string;
  /** Whether PUID/PGID can read, write and enter the folder. */
  usable: boolean;
}

/** Something the administrator should know about a change that succeeded. */
export type Notice =
  | { level: "warning"; code: "short-password" }
  | { level: "warning"; code: "disconnect-failed"; target: "user" | "share"; name: string }
  | {
      level: "warning";
      code: "folder-not-owned";
      path: string;
      /** Only set when the share has the field: missing means "shares". */
      storage?: string;
      folder: FolderState;
      owner: { uid: number; gid: number };
    }
  /** The files of a deleted share were to be deleted, but none were touched. */
  | { level: "warning"; code: "files-kept"; path: string; storage?: string; reason: string }
  /** Deleting failed or was only partly done. The path is that of the folder with what is left. */
  | { level: "warning"; code: "files-left"; path: string; storage?: string; reason: string }
  | { level: "note"; code: "access-after-reconnect"; share: string }
  | { level: "note"; code: "limit-after-reconnect"; share: string }
  | { level: "note"; code: "time-machine-after-reconnect"; share: string }
  | { level: "note"; code: "time-machine-needs-writer"; share: string }
  | { level: "warning"; code: "limit-over-space"; share: string; limitGB: number; roomGB: number }
  | { level: "warning"; code: "other-files"; share: string }
  | { level: "warning"; code: "apply-warning"; text: string }
  | { level: "warning"; code: "audit-failed"; reason: string };

/** A text without a full stop, and perhaps a command that the administrator can run on the host. */
export interface NoticeText {
  text: string;
  command?: string;
}

const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

function describeFolder(notice: Extract<Notice, { code: "folder-not-owned" }>): NoticeText {
  const { folder, owner } = notice;
  // With ./ first, a folder name that starts with - is not read as an option.
  const path = shellQuote(`./${notice.path}`);
  const wanted = `${owner.uid}:${owner.gid}`;
  const what = `the folder ${shareFolder(notice)} is owned by ${folder.uid}:${folder.gid} with mode ${folder.mode}`;
  const fix = `Nothing was changed. To fix it, run this on the host, in the folder that is mounted at ${storageFolder(storageOf(notice))}`;
  if (folder.uid !== owner.uid || folder.gid !== owner.gid) {
    return {
      text: `${what}, not by ${wanted} (PUID:PGID), so clients may be denied access. ${fix}`,
      command: `sudo chown -R ${wanted} ${path}`,
    };
  }
  if (/^[0-7]?7[0-7]{2}$/.test(folder.mode)) {
    return {
      text: `clients cannot use the folder ${shareFolder(notice)}, because a folder above it does not let ${wanted} (PUID:PGID) in`,
    };
  }
  return {
    text: `${what}, so clients may be denied access. ${fix}`,
    command: `sudo chmod -R u+rwX ${path}`,
  };
}

/** The text that the CLI and the web UI show. */
export function describeNotice(notice: Notice): NoticeText {
  switch (notice.code) {
    case "short-password":
      return { text: "the password has fewer than 8 characters" };
    case "disconnect-failed":
      return {
        text: `the change is in force, but a client connected ${notice.target === "user" ? "as" : "to"} '${notice.name}' could not be disconnected and may keep its old access until it reconnects`,
      };
    case "folder-not-owned":
      return describeFolder(notice);
    case "files-kept":
      return { text: `the files in ${shareFolder(notice)} were kept: ${notice.reason}` };
    case "files-left":
      return {
        text: `not all files were deleted. What is left is in ${shareFolder(notice)}, which you can delete by hand on the server: ${notice.reason}`,
      };
    case "access-after-reconnect":
      return {
        text: `clients that are already connected to '${notice.share}' can write when they have reconnected`,
      };
    case "limit-after-reconnect":
      return {
        text: `clients that are already connected to '${notice.share}' see the new size when they have reconnected`,
      };
    case "time-machine-after-reconnect":
      return {
        text: `clients that are already connected to '${notice.share}' can use it for Time Machine when they have reconnected`,
      };
    case "time-machine-needs-writer":
      return {
        text: `nobody has read/write access to '${notice.share}', and a Mac needs a user with it to back up`,
      };
    case "limit-over-space":
      return {
        text: `the limit of '${notice.share}' is ${notice.limitGB} GB, but the disk only has room for ${notice.roomGB} GB of backups, counting the free space and the backups that are there already. The Mac is told that there is more room than there is, and the disk can become full. Choose a lower limit or make room on the disk`,
      };
    case "other-files":
      return {
        text: `the folder of '${notice.share}' already has other files than backups. They do not count towards the limit, so the share can use more space than the limit says`,
      };
    case "apply-warning":
      return { text: notice.text };
    case "audit-failed":
      return { text: `the audit log could not be written: ${notice.reason}` };
  }
}

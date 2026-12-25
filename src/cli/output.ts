import { type Config, isTimeMachine, type Share, storageOf } from "../config/schema.ts";
import { formatBytes } from "../samba/folder-size.ts";
import { describeNotice, type Notice } from "../samba/notices.ts";
import {
  CONNECTION_COLUMNS,
  connectionCells,
  OPEN_FILE_COLUMNS,
  openFileCells,
  type RunningStatus,
} from "../samba/status.ts";
import type { StorageState } from "../samba/storages.ts";

/** Aligns the columns with spaces. */
export function table(rows: readonly (readonly string[])[]): string {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map((row) => [...(row[column] ?? "")].length)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell + " ".repeat((widths[column] ?? 0) - [...cell].length))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

export function userTable(config: Config): string {
  return table([
    ["NAME", "STATE", "CREATED", "SHARES"],
    ...config.users.map((user) => {
      const shares = config.shares.flatMap((share) =>
        share.access
          .filter((entry) => entry.user === user.name)
          .map((entry) => `${share.name}:${entry.level}`),
      );
      return [
        user.name,
        user.enabled ? "enabled" : "disabled",
        user.createdAt,
        shares.join(" ") || "-",
      ];
    }),
  ]);
}

const STATE_TEXT: Record<StorageState["state"], string> = {
  available: "available",
  empty: "disk not mounted?",
  "not-mounted": "not mounted",
};

function timeMachineCell(share: Share): string {
  if (!isTimeMachine(share)) return "-";
  return share.timeMachineGB === undefined ? "no limit" : `${share.timeMachineGB} GB`;
}

/** "storages" are those of listStorages(), and tell which of them cannot be used. */
export function shareTable(config: Config, storages: readonly StorageState[] = []): string {
  const states = new Map(storages.map(({ name, state }) => [name, state]));
  const storageCell = (name: string) => {
    const state = states.get(name) ?? "available";
    return state === "available" ? name : `${name} (${STATE_TEXT[state]})`;
  };
  return table([
    ["NAME", "STORAGE", "FOLDER", "VISIBLE", "READ-ONLY", "TIME MACHINE", "ACCESS", "COMMENT"],
    ...config.shares.map((share) => [
      share.name,
      storageCell(storageOf(share)),
      share.path,
      share.browseable ? "yes" : "no",
      share.readOnly ? "yes" : "no",
      timeMachineCell(share),
      share.access.map((entry) => `${entry.user}:${entry.level}`).join(" ") || "-",
      share.comment || "-",
    ]),
  ]);
}

/** The storages, each with its free bytes, or undefined when they are not known. */
export function storageTable(
  storages: readonly (StorageState & { free: number | undefined })[],
): string {
  return table([
    ["NAME", "FOLDER", "FREE", "SHARES", "STATE"],
    ...storages.map(({ name, folder, state, shares, free }) => {
      const space = free === undefined ? "unknown" : formatBytes(free);
      return [
        name,
        folder,
        // Without its disk, the free space would be that of another one.
        state === "available" ? space : "-",
        String(shares.length),
        STATE_TEXT[state],
      ];
    }),
  ]);
}

/** The text of a warning or note. A command to run comes last, on a line of its own. */
export function noticeText(notice: Notice): string {
  const { text, command } = describeNotice(notice);
  return command === undefined ? text : `${text}:\n  ${command}`;
}

/** The status of a running smbd: the version, the connections and the open files. */
export function statusText(status: RunningStatus): string {
  const head = (columns: readonly string[]) => columns.map((column) => column.toUpperCase());
  const connections =
    status.connections.length === 0
      ? "Connections: none"
      : `Connections:\n${table([head(CONNECTION_COLUMNS), ...status.connections.map(connectionCells)])}`;
  const files =
    status.openFiles.length === 0
      ? "Open files: none"
      : `Open files:\n${table([head(OPEN_FILE_COLUMNS), ...status.openFiles.map(openFileCells)])}`;
  return `smbd is running (Samba ${status.version}).\n\n${connections}\n\n${files}`;
}

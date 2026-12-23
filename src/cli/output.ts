import type { Config } from "../config/schema.ts";
import { describeNotice, type Notice } from "../samba/notices.ts";
import {
  CONNECTION_COLUMNS,
  connectionCells,
  OPEN_FILE_COLUMNS,
  openFileCells,
  type RunningStatus,
} from "../samba/status.ts";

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

export function shareTable(config: Config): string {
  return table([
    ["NAME", "FOLDER", "VISIBLE", "READ-ONLY", "TIME MACHINE", "ACCESS", "COMMENT"],
    ...config.shares.map((share) => [
      share.name,
      share.path,
      share.browseable ? "yes" : "no",
      share.readOnly ? "yes" : "no",
      share.timeMachineGB === undefined ? "-" : `${share.timeMachineGB} GB`,
      share.access.map((entry) => `${entry.user}:${entry.level}`).join(" ") || "-",
      share.comment || "-",
    ]),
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

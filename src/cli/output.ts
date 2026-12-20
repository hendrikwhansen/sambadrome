import type { Config } from "../config/schema.ts";
import { describeNotice, type Notice } from "../samba/notices.ts";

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
    ["NAME", "FOLDER", "VISIBLE", "READ-ONLY", "ACCESS", "COMMENT"],
    ...config.shares.map((share) => [
      share.name,
      share.path,
      share.browseable ? "yes" : "no",
      share.readOnly ? "yes" : "no",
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

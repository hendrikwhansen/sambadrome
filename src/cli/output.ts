import type { Config } from "../config/schema.ts";
import type { Notice } from "../samba/notices.ts";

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

const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

function folderText(notice: Extract<Notice, { code: "folder-not-owned" }>): string {
  const { folder, owner } = notice;
  // With ./ first, a folder name that starts with - is not read as an option.
  const path = shellQuote(`./${notice.path}`);
  const wanted = `${owner.uid}:${owner.gid}`;
  const what = `the folder /shares/${notice.path} is owned by ${folder.uid}:${folder.gid} with mode ${folder.mode}`;
  const where = "on the host, in the folder that is mounted at /shares";
  if (folder.uid !== owner.uid || folder.gid !== owner.gid) {
    return `${what}, not by ${wanted} (PUID:PGID), so clients may be denied access. Nothing was changed. To fix it, run this ${where}:\n  sudo chown -R ${wanted} ${path}`;
  }
  if (/^[0-7]?7[0-7]{2}$/.test(folder.mode)) {
    return `clients cannot use the folder /shares/${notice.path}, because a folder above it does not let ${wanted} (PUID:PGID) in`;
  }
  return `${what}, so clients may be denied access. Nothing was changed. To fix it, run this ${where}:\n  sudo chmod -R u+rwX ${path}`;
}

export function noticeText(notice: Notice): string {
  switch (notice.code) {
    case "short-password":
      return "the password has fewer than 8 characters";
    case "disconnect-failed":
      return notice.target === "user"
        ? `the change is in force, but a client connected as '${notice.name}' could not be disconnected and may keep its old access until it reconnects`
        : `the change is in force, but a client connected to '${notice.name}' could not be disconnected and may keep its old access until it reconnects`;
    case "folder-not-owned":
      return folderText(notice);
    case "access-after-reconnect":
      return `clients that are already connected to '${notice.share}' can write when they have reconnected`;
  }
}

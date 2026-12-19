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
      folder: FolderState;
      owner: { uid: number; gid: number };
    }
  | { level: "note"; code: "access-after-reconnect"; share: string };

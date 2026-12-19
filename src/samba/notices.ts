/** Something the administrator should know about a change that succeeded. */
export type Notice =
  | { level: "warning"; code: "short-password" }
  | { level: "warning"; code: "disconnect-failed"; target: "user" | "share"; name: string };

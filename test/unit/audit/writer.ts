// A helper for audit-log.test.ts: appends entries from its own process.
import { AuditLog } from "../../../src/audit/audit-log.ts";
import { FileLock } from "../../../src/config/lock.ts";

const [dir = "", name = "", count = "0", maxBytes = "0"] = process.argv.slice(2);
const log = new AuditLog({
  dir,
  lock: new FileLock(dir, 30_000, "audit"),
  maxBytes: Number(maxBytes),
});
for (let i = 0; i < Number(count); i++) {
  await log.append({
    actor: "cli",
    source: "cli",
    action: "share.add",
    target: `${name}-${i}`,
    result: "ok",
  });
}

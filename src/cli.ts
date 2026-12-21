import { containerAuditLog } from "./audit/audit-log.ts";
import { AdminStore } from "./auth/admin-store.ts";
import { readPassword } from "./cli/password-input.ts";
import { run } from "./cli/run.ts";
import { messageOf } from "./errors.ts";
import { containerService } from "./samba/service.ts";

try {
  const service = containerService(process.env);
  process.exitCode = await run(process.argv.slice(2), {
    admin: new AdminStore("/data/config", service.lock),
    audit: containerAuditLog(process.env),
    service,
    readPassword: () => readPassword(process.stdin, process.stderr),
    stdout: (text) => console.log(text),
    stderr: (text) => console.error(text),
  });
} catch (error) {
  // For example an invalid AUDIT_LOG_MAX_MB: no command is run.
  console.error(`error: ${messageOf(error)}`);
  process.exitCode = 1;
}
// Without this, an open stdin would keep the process running.
process.stdin.destroy();

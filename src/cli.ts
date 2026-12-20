import { AdminStore } from "./auth/admin-store.ts";
import { readPassword } from "./cli/password-input.ts";
import { run } from "./cli/run.ts";
import { containerService } from "./samba/service.ts";

const service = containerService(process.env);

process.exitCode = await run(process.argv.slice(2), {
  admin: new AdminStore("/data/config", service.lock),
  service,
  readPassword: () => readPassword(process.stdin, process.stderr),
  stdout: (text) => console.log(text),
  stderr: (text) => console.error(text),
});
// Without this, an open stdin would keep the process running.
process.stdin.destroy();

import { readPassword } from "./cli/password-input.ts";
import { run } from "./cli/run.ts";
import { FileLock } from "./config/lock.ts";
import { ConfigStore } from "./config/store.ts";
import { Smbctl } from "./samba/smbctl.ts";

process.exitCode = await run(process.argv.slice(2), {
  service: {
    store: new ConfigStore("/data/config"),
    smbctl: new Smbctl(),
    lock: new FileLock("/run/posh-samba"),
    owner: { uid: Number(process.env.PUID || 1000), gid: Number(process.env.PGID || 1000) },
  },
  readPassword: () => readPassword(process.stdin, process.stderr),
  stdout: (text) => console.log(text),
  stderr: (text) => console.error(text),
});
// Without this, an open stdin would keep the process running.
process.stdin.destroy();

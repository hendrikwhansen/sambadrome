// Runs inside the Sambadrome container, started by smbctl-input.test.ts: one "docker exec" for every
// call would take minutes. Runs smbctl for each case in a file, the way the web UI does, and prints
// what came back and what Samba had afterwards.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export interface Case {
  args: string[];
  stdin: string;
}

export interface Outcome {
  code: number | null;
  stderr: string;
  /** The text of smb.conf. */
  smbConf: string;
  /** What Samba itself reads in smb.conf. */
  testparm: string;
  /** The Linux accounts and the Samba accounts with their password hashes. */
  accounts: string;
}

const SMBCTL = ["webui", "s6-sudo", "-e", "/run/sambadrome-smbctl/socket"];

function run(file: string, args: string[], input = "") {
  const { status, stdout, stderr } = spawnSync(file, args, { input, encoding: "utf8" });
  return { status, stdout, stderr };
}

const cases: Case[] = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8"));
const outcomes = cases.map(({ args, stdin }): Outcome => {
  const { status, stderr } = run("s6-setuidgid", [...SMBCTL, ...args], stdin);
  return {
    code: status,
    stderr,
    smbConf: readFileSync("/etc/samba/smb.conf", "utf8"),
    testparm: run("testparm", ["-s"]).stdout,
    accounts: readFileSync("/etc/passwd", "utf8") + run("pdbedit", ["-L", "-w"]).stdout,
  };
});
console.log(JSON.stringify(outcomes));

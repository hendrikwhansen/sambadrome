import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const composeFile = join(import.meta.dirname, "compose.yaml");

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

function docker(args: readonly string[], stdin = ""): Promise<Result> {
  return new Promise((resolve) => {
    const child = execFile("docker", args, { encoding: "utf8" }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
      resolve({ code, stdout, stderr: stderr || (error?.message ?? "") });
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(stdin);
  });
}

export async function waitFor(
  what: string,
  check: () => Promise<boolean>,
  seconds = 60,
): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

/** Runs a shell script as root in a new container that has no volumes and no posh-samba running. */
export function runInImage(script: string, stdin = ""): Promise<Result> {
  const image = process.env.POSH_SAMBA_IMAGE ?? "posh-samba:dev";
  // --init: as process 1, the script would ignore the signal that timeout sends.
  const options = ["--rm", "--init", "-i", "--network", "none", "--entrypoint", "sh"];
  return docker(["run", ...options, image, "-c", script], stdin);
}

/** A running posh-samba container and a client container, with volumes of their own. */
export class Stack {
  readonly #project = `posh-samba-test-${randomUUID().slice(0, 8)}`;

  compose(args: readonly string[], stdin?: string): Promise<Result> {
    return docker(["compose", "-p", this.#project, "-f", composeFile, ...args], stdin);
  }

  async #mustCompose(...args: string[]): Promise<Result> {
    const result = await this.compose(args);
    if (result.code !== 0) throw new Error(`docker compose ${args.join(" ")}: ${result.stderr}`);
    return result;
  }

  /** Starts both containers, or creates them again after down(). */
  async up(): Promise<void> {
    await this.#mustCompose("up", "-d");
    await this.#ready();
  }

  /** Stops and starts the posh-samba container without creating it again. */
  async restart(): Promise<void> {
    await this.#mustCompose("restart", "samba");
    await this.#ready();
  }

  async #ready(): Promise<void> {
    try {
      await waitFor(
        "smbd",
        async () => (await this.samba("smbcontrol", "smbd", "ping")).code === 0,
      );
      await waitFor(
        "smbclient in the client container",
        async () => (await this.client("smbclient", "--version")).code === 0,
        120,
      );
      await waitFor(
        "the web UI",
        async () => (await this.client("curl", "-s", "http://samba:8080/login")).code === 0,
      );
    } catch (error) {
      throw new Error(`${(error as Error).message}\n${await this.logs()}`);
    }
  }

  /** Removes the containers and keeps the volumes, like "docker compose down". */
  async down(): Promise<void> {
    await this.#mustCompose("down");
  }

  /** Removes everything. Call it in after(). */
  async destroy(): Promise<void> {
    await this.compose(["down", "--volumes", "--timeout", "1"]);
  }

  async logs(): Promise<string> {
    return (await this.compose(["logs", "--no-color", "samba"])).stdout;
  }

  /** Runs a command as root in the posh-samba container. */
  samba(...command: string[]): Promise<Result> {
    return this.compose(["exec", "-T", "samba", ...command]);
  }

  /** Like samba(), with text on stdin. */
  sambaInput(stdin: string, ...command: string[]): Promise<Result> {
    return this.compose(["exec", "-T", "samba", ...command], stdin);
  }

  /** Runs smbctl the way the Node.js code does: as webui, through sudo. */
  smbctl(stdin: string, ...args: string[]): Promise<Result> {
    const command = ["sudo", "-n", "/usr/local/bin/smbctl", ...args];
    return this.compose(["exec", "-T", "-u", "webui", "samba", ...command], stdin);
  }

  client(...command: string[]): Promise<Result> {
    return this.compose(["exec", "-T", "client", ...command]);
  }

  /** Runs one smbclient command, such as "ls", on a new connection. */
  smb(share: string, login: string, command: string): Promise<Result> {
    return this.client("smbclient", `//samba/${share}`, "-U", login, "-c", command);
  }

  /** Connects and stays connected. Options are more arguments for smbclient. */
  async connect(share: string, login: string, ...options: string[]): Promise<OpenClient> {
    const args = ["exec", "-T", "client", "smbclient", `//samba/${share}`, "-U", login, ...options];
    const child = spawn("docker", ["compose", "-p", this.#project, "-f", composeFile, ...args]);
    const client = new OpenClient(this, child);
    if (!(await client.run("pwd"))) throw new Error(`could not connect to ${share}`);
    return client;
  }
}

/** smbclient kept open on one connection. Its output is buffered, so look at the effects instead. */
export class OpenClient {
  readonly #stack: Stack;
  readonly #child: ChildProcessWithoutNullStreams;
  #ended = false;

  constructor(stack: Stack, child: ChildProcessWithoutNullStreams) {
    this.#stack = stack;
    this.#child = child;
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("exit", () => {
      this.#ended = true;
    });
  }

  /** Runs a command and waits until it is done. False when smbclient has ended. */
  async run(command: string): Promise<boolean> {
    const marker = `/tmp/${randomUUID()}`;
    this.#child.stdin.write(`${command}\n`);
    await sleep(100);
    // "!" runs a command in the client container, after the one before it.
    this.#child.stdin.write(`!touch ${marker}\n`);
    await waitFor(`"${command}" to finish`, async () => {
      if (this.#ended) return true;
      if ((await this.#stack.client("test", "-e", marker)).code === 0) return true;
      // smbclient reads ahead, and only looks at the next line when something new arrives.
      this.#child.stdin.write("\n");
      return false;
    });
    return !this.#ended;
  }

  /** Whether a new file can be written over this connection. */
  async canWrite(folder: string): Promise<boolean> {
    const name = `${randomUUID()}.txt`;
    await this.run(`put /etc/hostname ${name}`);
    return (await this.#stack.client("test", "-e", `/shares/${folder}/${name}`)).code === 0;
  }

  /** Whether a file in the share can be read over this connection. */
  async canRead(file: string): Promise<boolean> {
    const copy = `/tmp/${randomUUID()}`;
    await this.run(`get ${file} ${copy}`);
    return (await this.#stack.client("test", "-s", copy)).code === 0;
  }

  close(): void {
    this.#child.kill();
  }
}

export interface Page {
  status: number;
  location: string;
  cookie: string;
  body: string;
}

/** Uses the web UI with curl in the client container, with a cookie jar of its own. */
export class Browser {
  readonly #stack: Stack;
  readonly #jar = `/tmp/${randomUUID()}.jar`;
  #csrf = "";
  #revision = "";

  constructor(stack: Stack) {
    this.#stack = stack;
  }

  get(path: string): Promise<Page> {
    return this.#curl(path);
  }

  /** Sends a form with the CSRF token and the revision of the last page, unless they are given. */
  post(path: string, fields: Record<string, string> = {}): Promise<Page> {
    const body = new URLSearchParams({
      _csrf: this.#csrf,
      revision: this.#revision,
      ...fields,
    }).toString();
    return this.#curl(path, "--data-raw", body);
  }

  async #curl(path: string, ...options: string[]): Promise<Page> {
    const url = `http://samba:8080${path}`;
    const jar = ["-b", this.#jar, "-c", this.#jar];
    const result = await this.#stack.client("curl", "-s", "-i", ...jar, ...options, url);
    if (result.code !== 0) throw new Error(`curl ${path}: ${result.code} ${result.stderr}`);
    const end = result.stdout.indexOf("\r\n\r\n");
    const head = result.stdout.slice(0, end);
    const body = result.stdout.slice(end + 4);
    const header = (name: string) => new RegExp(`^${name}: (.*?)\r?$`, "im").exec(head)?.[1] ?? "";
    this.#csrf = /name="_csrf" value="([^"]+)"/.exec(body)?.[1] ?? this.#csrf;
    this.#revision = /name="revision" value="([^"]*)"/.exec(body)?.[1] ?? this.#revision;
    return {
      status: Number(head.split(" ", 2)[1]),
      location: header("location"),
      cookie: header("set-cookie"),
      body,
    };
  }
}

/** Starts posh-samba with a given config.json and returns its log after it has stopped. */
export async function startWithConfig(stack: Stack, text: string): Promise<Result> {
  const script = "cat > /data/config/config.json";
  const prepare = await stack.compose(
    ["run", "--rm", "-T", "--no-deps", "--entrypoint", "sh", "samba", "-c", script],
    text,
  );
  if (prepare.code !== 0) throw new Error(prepare.stderr);
  // "run" without --detach gives the container's own exit code.
  return stack.compose(["run", "--rm", "-T", "--no-deps", "samba"]);
}

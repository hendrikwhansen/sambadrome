import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

export function docker(args: readonly string[], stdin = "", env = process.env): Promise<Result> {
  return new Promise((resolve) => {
    const options = { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 } as const;
    const child = execFile("docker", args, options, (error, stdout, stderr) => {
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

/** Runs a shell script as root in a new container that has no volumes and no Sambadrome running. */
export function runInImage(script: string, stdin = ""): Promise<Result> {
  const image = process.env.SAMBADROME_IMAGE ?? "sambadrome:dev";
  // --init: as process 1, the script would ignore the signal that timeout sends.
  const options = ["--rm", "--init", "-i", "--network", "none", "--entrypoint", "sh"];
  return docker(["run", ...options, image, "-c", script], stdin);
}

/**
 * Starts Sambadrome with the given --mount options and waits until it has stopped. Returns the
 * exit code of the container and its log.
 */
export async function startWithMounts(mounts: readonly string[]): Promise<Result> {
  const image = process.env.SAMBADROME_IMAGE ?? "sambadrome:dev";
  // The privileges of compose.example.yaml, as in test/smoke-test.sh.
  const options = ["-d", "--network", "none", "--cap-drop", "ALL"];
  for (const name of ["CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "SETGID", "SETUID"]) {
    options.push("--cap-add", name);
  }
  options.push("--security-opt", "no-new-privileges:true");
  for (const mount of mounts) options.push("--mount", mount);
  const started = await docker(["run", ...options, image]);
  const id = started.stdout.trim();
  try {
    if (started.code !== 0) throw new Error(`docker run: ${started.stderr}`);
    await waitFor("the container to stop", async () => {
      const state = await docker(["inspect", "-f", "{{.State.Running}}", id]);
      return state.stdout.trim() === "false";
    });
    const code = await docker(["inspect", "-f", "{{.State.ExitCode}}", id]);
    const log = await docker(["logs", id]);
    return { code: Number(code.stdout.trim()), stdout: log.stdout, stderr: log.stderr };
  } finally {
    if (id !== "") await docker(["rm", "-f", "-v", id]);
  }
}

/** Where the s6 service smbctl listens in the container. */
export const SMBCTL_SOCKET = "/run/sambadrome-smbctl/socket";

/** A running Sambadrome container and a client container, with volumes of their own. */
export class Stack {
  readonly #args: readonly string[];
  readonly #env: NodeJS.ProcessEnv;

  /** Another compose file in this folder, and the variables it uses. */
  constructor(file = "compose.yaml", env: Record<string, string> = {}) {
    const project = `sambadrome-test-${randomUUID().slice(0, 8)}`;
    this.#args = ["compose", "-p", project, "-f", join(import.meta.dirname, file)];
    this.#env = { ...process.env, ...env };
  }

  /** Changes variables of the compose file. up() then creates the containers again. */
  set(env: Record<string, string>): void {
    Object.assign(this.#env, env);
  }

  compose(args: readonly string[], stdin?: string): Promise<Result> {
    return docker([...this.#args, ...args], stdin, this.#env);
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

  /** Stops and starts the Sambadrome container without creating it again. */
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

  /** Runs a command as root in the Sambadrome container. */
  samba(...command: string[]): Promise<Result> {
    return this.compose(["exec", "-T", "samba", ...command]);
  }

  /** Like samba(), with text on stdin. */
  sambaInput(stdin: string, ...command: string[]): Promise<Result> {
    return this.compose(["exec", "-T", "samba", ...command], stdin);
  }

  /** Runs smbctl the way the Node.js code does: as webui, through the s6 service smbctl. */
  smbctl(stdin: string, ...args: string[]): Promise<Result> {
    const command = ["s6-sudo", "-e", SMBCTL_SOCKET, ...args];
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
    const child = spawn("docker", [...this.#args, ...args], { env: this.#env });
    const client = new OpenClient(this, child);
    if (!(await client.run("pwd"))) throw new Error(`could not connect to ${share}`);
    return client;
  }
}

/** A Sambadrome container that is on two networks and has LAN_IP set to its address on one of them. */
export class LanStack extends Stack {
  /** The address in LAN_IP. The client container is on the same network. */
  readonly address: string;

  constructor(env: Record<string, string> = {}) {
    // 198.18.0.0/15 is reserved for tests. A random part of it, because test files run in parallel.
    const net = `198.${randomInt(18, 20)}.${randomInt(256)}`;
    const start = 16 * randomInt(16);
    const address = `${net}.${start + 10}`;
    super("compose.lan.yaml", {
      TEST_LAN_SUBNET: `${net}.${start}/28`,
      TEST_LAN_IP: address,
      ...env,
    });
    this.address = address;
  }

  /** What the Sambadrome container listens on, such as "tcp 198.18.7.10:445", sorted. */
  async listening(): Promise<string[]> {
    const result = await this.samba("netstat", "-ltun");
    if (result.code !== 0) throw new Error(result.stderr);
    const lines = result.stdout.split("\n").map((line) => line.trim().split(/\s+/));
    return lines
      .filter(([protocol = ""]) => /^(tcp|udp)$/.test(protocol))
      .map(([protocol, , , address = ""]) => `${protocol} ${address}`)
      .filter((line) => !line.includes(" 127.0.0.11:")) // Docker's own DNS server
      .sort();
  }

  /** Runs probe.ts on another machine: "neighbour" is on the LAN, "stranger" on the other network. */
  async probe(from: "neighbour" | "stranger", ...args: string[]): Promise<string[]> {
    const script = await readFile(join(import.meta.dirname, "probe.ts"), "utf8");
    const node = ["node", "--input-type=module-typescript", "-", ...args];
    const result = await this.compose(["exec", "-T", from, ...node], script);
    if (result.code !== 0) throw new Error(result.stderr);
    return JSON.parse(result.stdout);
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

/** Starts Sambadrome with a given config.json and returns its log after it has stopped. */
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

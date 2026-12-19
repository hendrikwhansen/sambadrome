import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { ServiceError } from "../errors.ts";

/** Asks twice without echo on a terminal. Otherwise uses the first line on stdin. */
export async function readPassword(input: NodeJS.ReadStream, output: Writable): Promise<string> {
  return input.isTTY ? promptPassword(input, output) : firstLine(input);
}

async function promptPassword(input: NodeJS.ReadStream, output: Writable): Promise<string> {
  // readline echoes what is typed to its output, so it gets one that drops everything.
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = createInterface({ input, output: silent, terminal: true });
  // The iterator keeps lines that arrive early, for example when both are pasted at once.
  const lines = terminal[Symbol.asyncIterator]();
  const ask = async (question: string): Promise<string> => {
    output.write(question);
    const line = await lines.next();
    output.write("\n");
    if (line.done) throw new ServiceError("invalid", "cancelled"); // Ctrl-C or Ctrl-D
    return line.value;
  };
  try {
    const password = await ask("Password: ");
    if ((await ask("Repeat the password: ")) !== password) {
      throw new ServiceError("invalid", "the passwords do not match", { field: "password" });
    }
    return password;
  } finally {
    terminal.close();
  }
}

export async function firstLine(input: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) {
    chunks.push(Buffer.from(chunk));
    if (chunks.at(-1)?.includes(0x0a)) break;
  }
  const bytes = Buffer.concat(chunks);
  const end = bytes.indexOf(0x0a);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      end < 0 ? bytes : bytes.subarray(0, end),
    );
  } catch {
    throw new ServiceError("invalid", "the password is not valid UTF-8", { field: "password" });
  }
  const password = text.replace(/\r$/, "");
  if (password === "") {
    throw new ServiceError(
      "invalid",
      "no password was given. Run the command with 'docker exec -it' to be asked for it, or pipe it in with 'docker exec -i'",
      { field: "password" },
    );
  }
  return password;
}

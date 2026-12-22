import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type OpenClient, Stack, waitFor } from "./harness.ts";

const stack = new Stack();
let client: OpenClient | undefined;
let hanging: Promise<unknown> | undefined;

before(async () => {
  await stack.up();
  for (const [stdin, ...command] of [
    ["alice-first-pw1\n", "user", "add", "alice"],
    ["", "share", "add", "Data", "--path", "data"],
    ["", "access", "grant", "Data", "alice", "rw"],
  ] as const) {
    const result = await stack.sambaInput(stdin, "sambadrome", ...command);
    assert.equal(result.code, 0, result.stderr);
  }
});
after(async () => {
  client?.close();
  await stack.destroy();
  await hanging;
});

describe("docker stop", () => {
  it("ends with exit code 0, also with an open share and a request that never ends", async () => {
    client = await stack.connect("Data", "alice%alice-first-pw1");
    assert.equal(await client.canWrite("data"), true);
    // A form whose body never comes. It needs no login.
    const request =
      "POST /login HTTP/1.1\\r\\nHost: samba\\r\\nContent-Type: application/x-www-form-urlencoded\\r\\nContent-Length: 100\\r\\n\\r\\n";
    hanging = stack.client("sh", "-c", `(printf '${request}'; sleep 60) | nc samba 8080`);
    await waitFor("the request to arrive", async () => {
      const connections = (await stack.samba("netstat", "-tn")).stdout;
      return /:8080\s+\S+\s+ESTABLISHED/.test(connections);
    });

    const stopped = await stack.compose(["stop", "--timeout", "10", "samba"]);
    assert.equal(stopped.code, 0, stopped.stderr);
    const list = await stack.compose(["ps", "--all", "--format", "json", "samba"]);
    assert.equal(JSON.parse(list.stdout).ExitCode, 0, await stack.logs());
    const log = await stack.logs();
    for (const service of ["smbd", "webui"]) {
      assert.match(log, new RegExp(`service ${service} successfully stopped`));
    }
  });
});

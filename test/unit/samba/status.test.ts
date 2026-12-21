import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { emptyConfig } from "../../../src/config/schema.ts";
import { type RunCommand, Smbctl, SmbctlError } from "../../../src/samba/smbctl.ts";
import {
  connectionCells,
  openFileCells,
  parseStatus,
  type RunningStatus,
  readStatus,
} from "../../../src/samba/status.ts";
import { EMPTY_STATUS, SAMPLE_STATUS } from "./status-sample.ts";

const config = {
  ...emptyConfig(),
  shares: [
    {
      name: "data",
      path: "data",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [],
    },
  ],
};

const original = process.env.TZ;
afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

test("the sample gives one connection and one open file of alice", () => {
  const status = parseStatus(SAMPLE_STATUS, config);
  assert.equal(status.version, "4.23.14");
  assert.deepEqual(status.connections, [
    {
      user: "alice",
      address: "172.19.0.3",
      protocol: "SMB3_11",
      encryption: "off",
      share: "data",
      since: new Date("2026-12-20T23:26:12.641320+00:00"),
    },
  ]);
  assert.deepEqual(status.openFiles, [{ share: "data", file: "a.txt", user: "alice" }]);
});

// biome-ignore lint/suspicious/noExplicitAny: edits a parsed JSON sample
function change(edit: (json: Record<string, any>) => void): RunningStatus {
  const json = JSON.parse(SAMPLE_STATUS);
  edit(json);
  return parseStatus(JSON.stringify(json), config);
}

test("an encrypted tcon shows its cipher", () => {
  const status = change((json) => {
    json.tcons["3997127227"].encryption = { cipher: "AES-128-GCM", degree: "required" };
  });
  assert.equal(status.connections[0]?.encryption, "AES-128-GCM");
});

test("missing fields are shown as unknown", () => {
  const status = parseStatus(
    JSON.stringify({ tcons: { "1": {} }, open_files: { x: { opens: { "1/1": {} } } } }),
    config,
  );
  assert.equal(status.version, "unknown");
  assert.deepEqual(status.connections[0], {
    user: "unknown",
    address: "unknown",
    protocol: "unknown",
    encryption: "unknown",
    share: "unknown",
    since: undefined,
  });
  assert.deepEqual(status.openFiles, [{ share: "unknown", file: "unknown", user: "unknown" }]);
});

test("an open file in a folder that no share uses shows the folder", () => {
  const status = change((json) => {
    json.open_files["/shares/data/a.txt"].service_path = "/shares/other";
  });
  assert.equal(status.openFiles[0]?.share, "/shares/other");
});

test("two shares on one folder are told apart by the connection of the process", () => {
  const two = {
    ...config,
    shares: [
      ...config.shares,
      { ...config.shares[0], name: "Copy" } as (typeof config.shares)[number],
    ],
  };
  const status = parseStatus(SAMPLE_STATUS, two);
  assert.equal(status.openFiles[0]?.share, "data");
});

test("the empty status gives no rows", () => {
  const status = parseStatus(EMPTY_STATUS, config);
  assert.deepEqual(status.connections, []);
  assert.deepEqual(status.openFiles, []);
});

test("an answer that is not a status is refused", () => {
  for (const text of ["not json", "[]"]) {
    assert.throws(
      () => parseStatus(text, config),
      { message: "the answer from smbstatus is in a form posh-samba cannot read" },
      text,
    );
  }
});

test("readStatus gives running false for exit code 4 and rejects for 1", async () => {
  const failing =
    (code: number): RunCommand =>
    async () => {
      throw new SmbctlError("failed", code);
    };
  assert.deepEqual(await readStatus(new Smbctl(failing(4)), config), { running: false });
  await assert.rejects(readStatus(new Smbctl(failing(1)), config), SmbctlError);
  const ok: RunCommand = async () => ({ stdout: SAMPLE_STATUS, stderr: "" });
  assert.equal((await readStatus(new Smbctl(ok), config)).running, true);
});

test("the cells show since in the local time", () => {
  process.env.TZ = "Europe/Copenhagen";
  const status = parseStatus(SAMPLE_STATUS, config);
  assert.deepEqual(connectionCells(status.connections[0] as never), [
    "alice",
    "172.19.0.3",
    "SMB3_11",
    "off",
    "data",
    "2026-12-21 00:26:12",
  ]);
  assert.deepEqual(openFileCells(status.openFiles[0] as never), ["data", "a.txt", "alice"]);
});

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

function changeWith(
  withConfig: typeof config,
  // biome-ignore lint/suspicious/noExplicitAny: edits a parsed JSON sample
  edit: (json: Record<string, any>) => void,
): RunningStatus {
  const json = JSON.parse(SAMPLE_STATUS);
  edit(json);
  return parseStatus(JSON.stringify(json), withConfig);
}

// biome-ignore lint/suspicious/noExplicitAny: edits a parsed JSON sample
function change(edit: (json: Record<string, any>) => void): RunningStatus {
  return changeWith(config, edit);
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
      { message: "the answer from smbstatus is in a form Sambadrome cannot read" },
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

const SESSION = "504641066";
const TCON = "3997127227";

test("a tcon that says none takes the cipher of a session that is encrypted as a whole", () => {
  const status = change((json) => {
    json.sessions[SESSION].encryption = { cipher: "AES-128-GCM", degree: "full" };
  });
  assert.equal(status.connections[0]?.encryption, "AES-128-GCM");
});

test("a partly encrypted session is shown as unknown, as smbclient with encryption gives it", () => {
  // The real answer for an encrypting client before its first request on the share: the session
  // has a cipher, the tcon says none.
  const status = change((json) => {
    json.sessions[SESSION].encryption = { cipher: "AES-128-GCM", degree: "partial" };
  });
  assert.equal(status.connections[0]?.encryption, "unknown");
});

test("a tcon that is partly encrypted is shown as unknown", () => {
  const status = change((json) => {
    json.tcons[TCON].encryption = { cipher: "AES-128-GCM", degree: "partial" };
  });
  assert.equal(status.connections[0]?.encryption, "unknown");
});

test("a full tcon of a partly encrypted session shows its cipher, as after the first request", () => {
  // The real answer for an encrypting client after its first request on the share.
  const status = change((json) => {
    json.sessions[SESSION].encryption = { cipher: "AES-128-GCM", degree: "partial" };
    json.tcons[TCON].encryption = { cipher: "AES-128-GCM", degree: "full" };
  });
  assert.equal(status.connections[0]?.encryption, "AES-128-GCM");
});

test("no encryption on the tcon and the session is shown as off", () => {
  assert.equal(parseStatus(SAMPLE_STATUS, config).connections[0]?.encryption, "off");
});

test("a session without a tcon encryption is used on its own", () => {
  const status = change((json) => {
    delete json.tcons[TCON].encryption;
    json.sessions[SESSION].encryption = { cipher: "AES-256-GCM", degree: "full" };
  });
  assert.equal(status.connections[0]?.encryption, "AES-256-GCM");
});

test("a session is found by its record key when it has no session_id", () => {
  const status = change((json) => {
    delete json.sessions[SESSION].session_id;
  });
  assert.equal(status.connections[0]?.user, "alice");
  assert.equal(status.connections[0]?.protocol, "SMB3_11");
});

test("connections are sorted by user, share and address, and open files by share and file", () => {
  const withArchive = {
    ...config,
    shares: [...config.shares, { ...config.shares[0], name: "archive", path: "archive" }],
  };
  const status = changeWith(withArchive, (json) => {
    const session = json.sessions[SESSION];
    const tcon = json.tcons[TCON];
    json.sessions.b = { ...session, session_id: "b", username: "bob", remote_machine: "10.0.0.2" };
    json.sessions.a2 = { ...session, session_id: "a2", remote_machine: "10.0.0.1" };
    json.tcons.t1 = { ...tcon, session_id: "b", service: "data" };
    json.tcons.t2 = { ...tcon, session_id: "a2", service: "data" };
    json.tcons.t3 = { ...tcon, session_id: "a2", service: "archive" };
    json.open_files.z = {
      service_path: "/shares/data",
      filename: "z.txt",
      opens: { "289/4": { server_id: { pid: "289" } } },
    };
    json.open_files.y = {
      service_path: "/shares/archive",
      filename: "y.txt",
      opens: { "289/6": { server_id: { pid: "289" } } },
    };
    json.open_files.b = {
      service_path: "/shares/data",
      filename: "0.txt",
      opens: { "289/5": { server_id: { pid: "289" } } },
    };
  });
  assert.deepEqual(
    status.connections.map((c) => `${c.user} ${c.share} ${c.address}`),
    ["alice archive 10.0.0.1", "alice data 10.0.0.1", "alice data 172.19.0.3", "bob data 10.0.0.2"],
  );
  assert.deepEqual(
    status.openFiles.map((f) => `${f.share} ${f.file}`),
    ["archive y.txt", "data 0.txt", "data a.txt", "data z.txt"],
  );
});

test("the same folder name in two storages gives open files of two shares", () => {
  const withMedia = {
    ...config,
    shares: [...config.shares, { ...config.shares[0], name: "films", storage: "media" }],
  } as typeof config;
  const status = changeWith(withMedia, (json) => {
    json.open_files.m = {
      service_path: "/storage/media/data",
      filename: "m.txt",
      opens: { "289/7": { server_id: { pid: "289" } } },
    };
  });
  assert.deepEqual(
    status.openFiles.map((file) => `${file.share} ${file.file}`),
    ["data a.txt", "films m.txt"],
  );
});

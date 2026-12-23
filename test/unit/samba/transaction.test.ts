import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import { renderSmbConf } from "../../../src/samba/smb-conf.ts";
import { saveAndApply } from "../../../src/samba/transaction.ts";
import { content, context } from "./context.ts";

const base: Config = {
  version: 1,
  revision: 4,
  shares: [],
  users: [{ name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" }],
};

function changed(): Config {
  return {
    ...base,
    users: [...base.users, { name: "bob", enabled: true, createdAt: "2026-12-19T10:00:00Z" }],
  };
}

test("a changed configuration is saved before apply is called", async () => {
  const ctx = await context(base);
  try {
    const next = changed();
    const order: string[] = [];
    const save = ctx.store.save.bind(ctx.store);
    ctx.store.save = async (config) => {
      order.push("save");
      await save(config);
    };
    const run = ctx.smbctl.apply.bind(ctx.smbctl);
    ctx.smbctl.apply = async (text) => {
      order.push("apply");
      assert.deepEqual(await ctx.store.load(), next);
      return run(text);
    };
    await saveAndApply(ctx, base, next);
    assert.deepEqual(order, ["save", "apply"]);
    assert.equal(ctx.calls[0]?.stdin, renderSmbConf(next));
  } finally {
    await ctx.cleanup();
  }
});

test("smb.conf is bound to the LAN address", async () => {
  const ctx = await context(base);
  try {
    ctx.lanAddress = "192.168.1.10";
    const next = changed();
    await saveAndApply(ctx, base, next);
    assert.equal(ctx.calls[0]?.stdin, renderSmbConf(next, { lanAddress: "192.168.1.10" }));
  } finally {
    await ctx.cleanup();
  }
});

test("smb.conf has the shares of the storages that are mounted", async () => {
  const share = {
    path: "films",
    comment: "",
    browseable: true,
    readOnly: false,
    access: [],
  };
  const previous: Config = {
    ...base,
    shares: [
      { ...share, name: "Films", storage: "media" },
      { ...share, name: "Gone", storage: "files" },
    ],
  };
  const ctx = await context(previous);
  try {
    ctx.storages = ["shares", "media"].map((name) => ({ name, dir: join(ctx.dir, name) }));
    await saveAndApply(ctx, previous, { ...previous, users: changed().users });
    const conf = ctx.calls[0]?.stdin ?? "";
    assert.match(conf, /^\s*path = \/storage\/media\/films$/m);
    assert.doesNotMatch(conf, /\[Gone\]/);
  } finally {
    await ctx.cleanup();
  }
});

test("an unchanged configuration is applied and never saved", async () => {
  const ctx = await context(base);
  try {
    ctx.store.save = async () => {
      throw new Error("must not save");
    };
    await saveAndApply(ctx, base, structuredClone(base));
    assert.deepEqual(ctx.commands(), ["apply"]);
    assert.equal(ctx.calls[0]?.stdin, renderSmbConf(base));
  } finally {
    await ctx.cleanup();
  }
});

test("if apply fails the error is passed on and config.json is as before", async () => {
  for (const next of [changed(), structuredClone(base)]) {
    const ctx = await context(base);
    try {
      ctx.fail("apply", 1, "apply refused");
      await assert.rejects(saveAndApply(ctx, base, next), /apply refused/);
      assert.deepEqual(content(await ctx.store.load()), content(base));
    } finally {
      await ctx.cleanup();
    }
  }
});

test("undoOnError keeps both originals when the step and its undo fail", async () => {
  const { undoOnError } = await import("../../../src/samba/transaction.ts");
  const { detailOf } = await import("../../../src/errors.ts");
  const { SmbctlError } = await import("../../../src/samba/smbctl.ts");
  await assert.rejects(
    undoOnError(
      async () => {
        throw new SmbctlError("plain step", 1, "step original");
      },
      async () => {
        throw new SmbctlError("plain undo", 1, "undo original");
      },
    ),
    (error) => {
      assert.match(
        (error as Error).message,
        /^plain step\. The change could not be undone either: plain undo\./,
      );
      assert.equal(detailOf(error), "step original\nundo original");
      return true;
    },
  );
});

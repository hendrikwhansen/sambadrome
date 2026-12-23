import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { askDisk } from "../../../src/samba/disk.ts";

// Each test has a disk of its own, because the questions are remembered for the whole process.

/** A question that is only answered when the test says so. */
function held<T>() {
  let answer: (value: T) => void = () => {};
  let calls = 0;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return {
    ask: () => {
      calls++;
      return promise;
    },
    answer: (value: T) => answer(value),
    calls: () => calls,
  };
}

test("an answer is given, and an error gives undefined", async () => {
  assert.equal(await askDisk("/answers", "a", async () => 7), 7);
  const fail = () => Promise.reject(new Error("broken"));
  assert.equal(await askDisk("/answers", "a", fail), undefined);
  assert.equal(await askDisk("/answers", "a", async () => 8), 8);
});

test("different questions to a disk that answers run one after the other", async () => {
  let running = 0;
  let most = 0;
  const slowly = (value: string) => async () => {
    most = Math.max(most, ++running);
    await sleep(20);
    running--;
    return value;
  };
  const answers = await Promise.all([
    askDisk("/turns", "a", slowly("A")),
    askDisk("/turns", "b", slowly("B")),
  ]);
  assert.deepEqual(answers, ["A", "B"]);
  assert.equal(most, 1);
});

test("the same question at the same time is only asked once", async () => {
  const question = held<number>();
  const both = Promise.all([
    askDisk("/once", "a", question.ask),
    askDisk("/once", "a", question.ask),
  ]);
  question.answer(3);
  assert.deepEqual(await both, [3, 3]);
  assert.equal(question.calls(), 1);
});

test("nothing more is asked of a disk that is late, until it answers", async () => {
  const first = held<number>();
  const second = held<number>();
  assert.equal(await askDisk("/late", "a", first.ask, 20), undefined);
  // With a long limit: they must give undefined at once, not after it.
  const started = Date.now();
  assert.equal(await askDisk("/late", "b", second.ask, 10_000), undefined);
  assert.equal(await askDisk("/late", "a", first.ask, 10_000), undefined);
  assert.ok(Date.now() - started < 5000);
  assert.equal(second.calls(), 0);
  assert.equal(first.calls(), 1);
  assert.equal(await askDisk("/other", "a", async () => 1), 1);
  first.answer(1);
  await sleep(10);
  assert.equal(await askDisk("/late", "b", async () => 2), 2);
});

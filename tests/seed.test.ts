import assert from "node:assert/strict";
import { test } from "node:test";
import { generateSeed } from "../packages/core/seed.ts";

test("seeds are never 0, which Rough.js would treat as unseeded", (t) => {
  t.mock.method(Math, "random", () => 0);
  assert.equal(generateSeed(), 1);
});

test("seeds stay within Rough.js's 31-bit integer range", (t) => {
  for (const random of [0, 0.5, 1 - Number.EPSILON]) {
    t.mock.method(Math, "random", () => random);
    const seed = generateSeed();
    assert.ok(Number.isInteger(seed), `${random} → ${seed}`);
    assert.ok(seed >= 1 && seed <= 2 ** 31 - 1, `${random} → ${seed}`);
  }
});

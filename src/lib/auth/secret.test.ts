/**
 * Student passwords and PINs (M2 step 6, #28). Run with `npm test`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSecret, hashSecret, secretProblem, verifySecret } from "./secret.ts";

test("a hashed secret verifies, and nothing else does", async () => {
  const stored = await hashSecret("kite-7mbq-r4");
  assert.match(stored, /^scrypt\$32768\$8\$1\$/);
  assert.ok(!stored.includes("kite"));
  assert.equal(await verifySecret("kite-7mbq-r4", stored), true);
  assert.equal(await verifySecret("kite-7mbq-r5", stored), false);
  assert.equal(await verifySecret("", stored), false);
  assert.equal(await verifySecret("kite-7mbq-r4", "garbage"), false);
});

test("the same secret hashes differently each time (salted)", async () => {
  assert.notEqual(await hashSecret("482913"), await hashSecret("482913"));
});

test("PINs: six digits, and not an obvious one", () => {
  assert.equal(secretProblem("pin", "482913"), null);
  assert.equal(secretProblem("pin", "090412"), null);
  for (const weak of ["000000", "111111", "123456", "234567", "901234", "654321", "210987"]) {
    assert.match(secretProblem("pin", weak) ?? "", /too easy/, weak);
  }
  for (const bad of ["12345", "1234567", "12a456", " 48291"]) {
    assert.match(secretProblem("pin", bad) ?? "", /exactly 6 digits/, bad);
  }
});

test("passwords: 8 to 72 characters, not one repeated character, not the admission number", () => {
  assert.equal(secretProblem("password", "sunflower7"), null);
  assert.match(secretProblem("password", "short") ?? "", /at least 8/);
  assert.match(secretProblem("password", "x".repeat(73)) ?? "", /longer than 72/);
  assert.match(secretProblem("password", "aaaaaaaaaa") ?? "", /too easy/);
  assert.match(secretProblem("password", "sss/2024/0117", "SSS/2024/0117") ?? "", /admission number/);
});

test("generated secrets pass the rules they will be held to", () => {
  for (let i = 0; i < 200; i++) {
    const pin = generateSecret("pin");
    assert.equal(secretProblem("pin", pin), null, pin);
    const password = generateSecret("password");
    assert.match(password, /^[a-z2-9]{5}-[a-z2-9]{5}$/);
    assert.ok(!/[01oil]/.test(password), password);
    assert.equal(secretProblem("password", password), null, password);
  }
});

/**
 * M2 group 5 (#15): who a sign-in lets through, against a real v2 database.
 * Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "../school/test-db.ts";
import { rows, type Db } from "../school/common.ts";
import { checkSignIn } from "./sign-in.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
});
after(() => close());

async function account(userId: string) {
  const [row] = await rows<{ email: string; verified: boolean }>(db,
    sql`select email, email_verified_at is not null as verified from users where id = ${userId}`);
  return row;
}

test("sign-in: a member of an active school gets in, and their email is marked verified", async () => {
  assert.equal((await account(s.teacher.userId)).verified, false);
  assert.equal(await checkSignIn(db, { id: s.teacher.userId, email: s.teacher.email }), "ok");
  assert.equal((await account(s.teacher.userId)).verified, true);
  assert.equal(await checkSignIn(db, { id: s.teacher.userId, email: s.teacher.email }), "ok");
});

test("sign-in: no app account (never invited) is refused", async () => {
  const stranger = randomUUID();
  await db.execute(sql`insert into auth.users (id) values (${stranger})`);
  assert.equal(await checkSignIn(db, { id: stranger, email: "stranger@example.test" }), "no_account");
  assert.equal(await account(stranger), undefined);
});

test("sign-in: a suspended or departed member, or a suspended school, is refused", async () => {
  await db.execute(sql`update memberships set status = 'suspended' where id = ${s.teacher2.membershipId}`);
  assert.equal(await checkSignIn(db, { id: s.teacher2.userId, email: s.teacher2.email }), "no_school");
  await db.execute(sql`update memberships set status = 'left' where id = ${s.teacher2.membershipId}`);
  assert.equal(await checkSignIn(db, { id: s.teacher2.userId, email: s.teacher2.email }), "no_school");

  await db.execute(sql`update schools set status = 'suspended' where id = ${s.beta}`);
  assert.equal(await checkSignIn(db, { id: s.betaAdmin.userId, email: s.betaAdmin.email }), "no_school");
  await db.execute(sql`update schools set status = 'active' where id = ${s.beta}`);
  assert.equal(await checkSignIn(db, { id: s.betaAdmin.userId, email: s.betaAdmin.email }), "ok");
});

test("sign-in: a platform administrator needs no school", async () => {
  const id = randomUUID();
  await db.execute(sql`insert into auth.users (id) values (${id})`);
  await db.execute(sql`insert into users (id, email, name, platform_role) values (${id}, 'ops@example.test', 'Ops', 'super_admin')`);
  assert.equal(await checkSignIn(db, { id, email: "ops@example.test" }), "ok");
});

test("sign-in: a confirmed email change is copied, unless another account has that address", async () => {
  assert.equal(await checkSignIn(db, { id: s.registrar.userId, email: "New.Registrar@example.test" }), "ok");
  assert.equal((await account(s.registrar.userId)).email, "New.Registrar@example.test");

  // Same address in another case is not a change.
  assert.equal(await checkSignIn(db, { id: s.registrar.userId, email: "new.registrar@EXAMPLE.test" }), "ok");
  assert.equal((await account(s.registrar.userId)).email, "New.Registrar@example.test");

  assert.equal(await checkSignIn(db, { id: s.bursar.userId, email: s.admin.email }), "ok");
  assert.equal((await account(s.bursar.userId)).email, s.bursar.email);
});

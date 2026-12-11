/**
 * M2 step 6 (#28): student logins against a real v2 database: issuing,
 * signing in, lockout, unlocking, changing the secret, and the gate that
 * makes a student change an issued secret first. Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import {
  LOCK_MINUTES,
  MAX_ATTEMPTS,
  STUDENT_LOGIN_DOMAIN,
  changeOwnSecret,
  issueCredential,
  listCredentials,
  studentSignIn,
  unlockCredential,
  type StudentAuth,
} from "./credentials.ts";
import { CONTEXT_SQL } from "../auth/scope-sql.ts";
import { accountProfile } from "../auth/sign-in.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);
const errorOf = <T>(r: Result<T>) => (r.ok ? "" : r.error);

/** Stands in for Supabase Auth: rows in the test database's auth.users. */
const created: string[] = [];
const deleted: string[] = [];
const fakeAuth: StudentAuth = {
  async createUser() {
    const id = randomUUID();
    await db.execute(sql`insert into auth.users (id) values (${id})`);
    created.push(id);
    return id;
  },
  async deleteUser(id) {
    await db.execute(sql`delete from auth.users where id = ${id}`);
    deleted.push(id);
  },
};

const signIn = (admissionNo: string, secret: string, school = "alpha") => studentSignIn(db, { school, admissionNo, secret });
const credential = async (studentId: string) =>
  (await rows<{ failedAttempts: number; locked: boolean; mustChange: boolean; secretHash: string }>(
    db,
    sql`select failed_attempts as "failedAttempts", coalesce(locked_until > now(), false) as locked,
               must_change as "mustChange", secret_hash as "secretHash"
          from student_credentials where student_id = ${studentId}`,
  ))[0];
const audits = async (studentId: string) =>
  rows<{ action: string; actorId: string | null; details: Record<string, unknown> }>(
    db,
    sql`select action, actor_id as "actorId", details from audit_log where target_id = ${studentId} order by id`,
  );
const mustChangeInContext = async (userId: string) =>
  ((await db.execute(sql.raw(CONTEXT_SQL.replace("$1", `'${userId}'`)))) as unknown as { must_change: boolean }[])[0].must_change;

let bayoPassword = "";
let adaPin = "";

// ---------------------------------------------------------------- issuing

test("credentials: issuing a password creates the student's login, shown once and stored hashed", async () => {
  const issued = data(await issueCredential(db, s.registrar, { studentId: s.bayo, kind: "password" }, fakeAuth));
  assert.equal(issued.kind, "password");
  assert.equal(issued.reset, false);
  assert.equal(issued.admissionNo, "A/002");
  assert.match(issued.secret, /^[a-z2-9]{5}-[a-z2-9]{5}$/);
  bayoPassword = issued.secret;

  const [login] = await rows<{ userId: string; email: string; name: string; role: string; status: string }>(
    db,
    sql`select u.id as "userId", u.email, u.name, m.role, m.status
          from students st join users u on u.id = st.user_id join memberships m on m.user_id = u.id
         where st.id = ${s.bayo}`,
  );
  assert.equal(login.userId, created.at(-1));
  assert.ok(login.email.endsWith(`@${STUDENT_LOGIN_DOMAIN}`), login.email);
  assert.deepEqual([login.name, login.role, login.status], ["Bayo Ade", "student", "active"]);

  const row = await credential(s.bayo);
  assert.equal(row.mustChange, true);
  assert.ok(row.secretHash.startsWith("scrypt$") && !row.secretHash.includes(bayoPassword));

  const [a] = await audits(s.bayo);
  assert.equal(a.action, "credential.issued");
  assert.equal(a.actorId, s.registrar.userId);
  assert.ok(!JSON.stringify(a.details).includes(bayoPassword), "the secret must never reach the audit log");
});

test("credentials: a PIN for a student who already has a login keeps that login", async () => {
  const before = created.length;
  const issued = data(await issueCredential(db, s.admin, { studentId: s.ada, kind: "pin" }, fakeAuth));
  assert.match(issued.secret, /^\d{6}$/);
  assert.equal(created.length, before, "no new Supabase user");
  adaPin = issued.secret;
});

test("credentials: the registrar's list shows each student's login state", async () => {
  const list = data(await listCredentials(db, s.registrar, "school"));
  const byNo = Object.fromEntries(list.map((r) => [r.admissionNo, r]));
  assert.deepEqual(Object.keys(byNo).sort(), ["A/001", "A/002"]);
  assert.deepEqual([byNo["A/002"].hasLogin, byNo["A/002"].kind, byNo["A/002"].mustChange], [true, "password", true]);
  assert.equal(byNo["A/001"].kind, "pin");
  assert.deepEqual(data(await listCredentials(db, s.registrar, "school", { classId: s.jss1 })).map((r) => r.admissionNo), ["A/001"]);
  // A teacher sees their own classes only.
  assert.deepEqual(data(await listCredentials(db, s.teacher, "assigned")).map((r) => r.admissionNo), ["A/001"]);
  assert.deepEqual(data(await listCredentials(db, s.teacher2, "assigned")), []);
});

test("credentials: only active students of the caller's own school get a login", async () => {
  assert.equal(status(await issueCredential(db, s.betaAdmin, { studentId: s.bayo, kind: "pin" }, fakeAuth)), 404);
  assert.equal(status(await issueCredential(db, s.registrar, { studentId: s.betaStudent, kind: "pin" }, fakeAuth)), 404);
  assert.equal(status(await issueCredential(db, s.registrar, { studentId: s.bayo }, fakeAuth)), 400);
  assert.equal(status(await issueCredential(db, s.registrar, { studentId: s.bayo, kind: "fingerprint" }, fakeAuth)), 400);

  const [withdrawn] = await rows<{ id: string }>(db, sql`insert into students (school_id, admission_no, first_name, last_name, status)
                                                        values (${s.alpha}, 'A/090', 'Wale', 'Gone', 'withdrawn') returning id`);
  assert.equal(status(await issueCredential(db, s.registrar, { studentId: withdrawn.id, kind: "pin" }, fakeAuth)), 400);
});

test("credentials: a student linked to a non-student account is refused, not converted", async () => {
  const [odd] = await rows<{ id: string }>(db, sql`insert into students (school_id, user_id, admission_no, first_name, last_name)
                                                   values (${s.alpha}, ${s.bursar.userId}, 'A/091', 'Odd', 'Link') returning id`);
  assert.equal(status(await issueCredential(db, s.registrar, { studentId: odd.id, kind: "pin" }, fakeAuth)), 409);
  assert.equal(await credential(odd.id), undefined);
  await db.execute(sql`delete from students where id = ${odd.id}`);
});

test("credentials: if the student gets a login meanwhile, the extra Supabase user is removed", async () => {
  const [racer] = await rows<{ id: string }>(db, sql`insert into students (school_id, admission_no, first_name, last_name)
                                                     values (${s.alpha}, 'A/092', 'Race', 'Case') returning id`);
  // While the first Supabase user is being created, another request links a login.
  const racing: StudentAuth = {
    async createUser(email) {
      const other = await fakeAuth.createUser(email);
      await db.execute(sql`insert into users (id, email, name) values (${other}, ${`other-${other}@example.test`}, 'Race Case')`);
      await db.execute(sql`insert into memberships (school_id, user_id, role) values (${s.alpha}, ${other}, 'student')`);
      await db.execute(sql`update students set user_id = ${other} where id = ${racer.id}`);
      return fakeAuth.createUser(email);
    },
    deleteUser: fakeAuth.deleteUser,
  };
  const issued = data(await issueCredential(db, s.registrar, { studentId: racer.id, kind: "pin" }, racing));
  assert.equal(issued.reset, false);
  assert.equal(deleted.at(-1), created.at(-1), "the unused Supabase user is deleted");
  await db.execute(sql`delete from students where id = ${racer.id}`);
});

// ---------------------------------------------------------------- signing in

test("sign-in: the admission number (any case) and secret open the right login", async () => {
  const ok = data(await signIn("a/002", bayoPassword));
  assert.equal(ok.mustChange, true);
  assert.equal(ok.schoolSlug, "alpha");
  const [bayo] = await rows<{ userId: string }>(db, sql`select user_id as "userId" from students where id = ${s.bayo}`);
  assert.equal(ok.userId, bayo.userId);
});

test("sign-in: wrong secret, unknown number and the wrong school all get the same answer", async () => {
  const wrong = await signIn("A/002", "not-it-at-all");
  const unknown = await signIn("A/999", bayoPassword);
  const elsewhere = await signIn("A/002", bayoPassword, "beta");
  for (const r of [wrong, unknown, elsewhere]) {
    assert.equal(status(r), 401);
    assert.equal(errorOf(r), "That admission number and password or PIN don't match.");
  }
  assert.equal(status(await signIn("A/002", "")), 400);
  // The one wrong guess counted; the successful sign-in before it had cleared the count.
  assert.equal((await credential(s.bayo)).failedAttempts, 1);
  data(await signIn("A/002", bayoPassword));
  assert.equal((await credential(s.bayo)).failedAttempts, 0);
});

test("lockout: the fifth wrong guess locks the login, even against the right secret", async () => {
  for (let i = 1; i < MAX_ATTEMPTS; i++) assert.equal(status(await signIn("A/002", `guess-${i}`)), 401);
  const fifth = await signIn("A/002", "guess-5");
  assert.equal(status(fifth), 423);
  assert.match(errorOf(fifth), new RegExp(`locked for ${LOCK_MINUTES} more minutes`));
  assert.equal(status(await signIn("A/002", bayoPassword)), 423);
  assert.equal((await credential(s.bayo)).failedAttempts, MAX_ATTEMPTS, "guesses while locked aren't checked or counted");

  const locked = (await audits(s.bayo)).filter((a) => a.action === "credential.locked");
  assert.equal(locked.length, 1);
  assert.equal(locked[0].actorId, null);
});

test("lockout: only staff who reach the student can unlock it", async () => {
  // Bayo is in JSS 2 Blue: teacher One teaches JSS 1 Gold only.
  assert.equal(status(await unlockCredential(db, s.teacher, "assigned", { studentId: s.bayo })), 404);
  assert.equal(status(await unlockCredential(db, s.betaAdmin, "school", { studentId: s.bayo })), 404);
  data(await unlockCredential(db, s.registrar, "school", { studentId: s.bayo }));
  assert.deepEqual(await credential(s.bayo).then((c) => [c.locked, c.failedAttempts]), [false, 0]);
  data(await signIn("A/002", bayoPassword));

  const unlocked = (await audits(s.bayo)).find((a) => a.action === "credential.unlocked");
  assert.deepEqual([unlocked?.actorId, unlocked?.details.wasLocked], [s.registrar.userId, true]);
});

test("lockout: a teacher can unlock a student in their own class", async () => {
  for (let i = 0; i < MAX_ATTEMPTS; i++) await signIn("A/001", "000000");
  assert.equal(status(await signIn("A/001", adaPin)), 423);
  assert.equal(status(await unlockCredential(db, s.teacher2, "assigned", { studentId: s.ada })), 404);
  data(await unlockCredential(db, s.teacher, "assigned", { studentId: s.ada }));
  data(await signIn("A/001", adaPin));
});

test("lockout: once a lock runs out, the count starts again", async () => {
  await db.execute(sql`update student_credentials set failed_attempts = ${MAX_ATTEMPTS}, locked_until = now() - interval '1 minute'
                       where student_id = ${s.bayo}`);
  assert.equal(status(await signIn("A/002", "still-wrong")), 401);
  assert.deepEqual(await credential(s.bayo).then((c) => [c.locked, c.failedAttempts]), [false, 1]);
  data(await signIn("A/002", bayoPassword));
});

test("sign-in: a suspended login is refused, but only once the secret is right", async () => {
  await db.execute(sql`update memberships set status = 'suspended'
                        where user_id = (select user_id from students where id = ${s.bayo})`);
  assert.equal(status(await signIn("A/002", bayoPassword)), 403);
  assert.equal(status(await signIn("A/002", "wrong-again")), 401);
  await db.execute(sql`update memberships set status = 'active'
                        where user_id = (select user_id from students where id = ${s.bayo})`);
  data(await signIn("A/002", bayoPassword));
});

// ---------------------------------------------------------------- changing it

test("change: a student must replace an issued PIN, and the gate lifts once they do", async () => {
  const ada = s.studentActor;
  assert.equal(await mustChangeInContext(ada.userId), true);
  assert.deepEqual(await accountProfile(db, ada.userId).then((p) => [p?.secretKind, p?.mustChangeSecret]), ["pin", true]);
  assert.equal(await mustChangeInContext(s.parent.userId), false, "only students are ever gated");

  const wrong = await changeOwnSecret(db, ada, { current: "999999", next: "482913" });
  assert.equal(status(wrong), 401);
  assert.equal((await credential(s.ada)).failedAttempts, 1, "a wrong current PIN counts as a guess");

  assert.match(errorOf(await changeOwnSecret(db, ada, { current: adaPin, next: "123456" })), /too easy/);
  assert.equal(status(await changeOwnSecret(db, ada, { current: adaPin, next: "12345" })), 400);
  assert.equal(status(await changeOwnSecret(db, ada, { current: adaPin, next: adaPin })), 400);

  const newPin = adaPin === "482913" ? "593024" : "482913";
  assert.deepEqual(data(await changeOwnSecret(db, ada, { current: adaPin, next: newPin })), { kind: "pin" });
  assert.equal(await mustChangeInContext(ada.userId), false);
  assert.equal((await accountProfile(db, ada.userId))?.mustChangeSecret, false);
  assert.equal(status(await signIn("A/001", adaPin)), 401);
  assert.equal(data(await signIn("A/001", newPin)).mustChange, false);
  assert.ok((await audits(s.ada)).some((a) => a.action === "credential.changed" && a.actorId === ada.userId));
  adaPin = newPin;
});

test("change: a password must follow the rules; people without a student login have nothing to change", async () => {
  const [bayo] = await rows<{ userId: string; membershipId: string }>(
    db,
    sql`select st.user_id as "userId", m.id as "membershipId" from students st join memberships m on m.user_id = st.user_id where st.id = ${s.bayo}`,
  );
  const bayoActor = { schoolId: s.alpha, userId: bayo.userId, membershipId: bayo.membershipId };
  assert.match(errorOf(await changeOwnSecret(db, bayoActor, { current: bayoPassword, next: "short" })), /at least 8/);
  assert.match(errorOf(await changeOwnSecret(db, bayoActor, { current: bayoPassword, next: "zzzzzzzzzz" })), /too easy/);
  data(await changeOwnSecret(db, bayoActor, { current: bayoPassword, next: "sunflower7" }));
  data(await signIn("A/002", "sunflower7"));
  assert.equal(status(await changeOwnSecret(db, s.parent, { current: "x", next: "sunflower7" })), 404);
});

test("reset: a new secret replaces the old one, clears any lock and must be changed again", async () => {
  for (let i = 0; i < MAX_ATTEMPTS; i++) await signIn("A/001", "000000");
  const issued = data(await issueCredential(db, s.registrar, { studentId: s.ada, kind: "password" }, fakeAuth));
  assert.equal(issued.reset, true);
  assert.equal(status(await signIn("A/001", adaPin)), 401);
  assert.equal(data(await signIn("A/001", issued.secret)).mustChange, true);
  assert.equal(await mustChangeInContext(s.studentActor.userId), true);

  const reset = (await audits(s.ada)).filter((a) => a.action === "credential.reset").at(-1);
  assert.deepEqual([reset?.details.kind, reset?.details.previousKind], ["password", "pin"]);
});

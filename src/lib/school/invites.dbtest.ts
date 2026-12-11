/**
 * M2 step 3 (#15, #5): platform schools, invites and accepting them,
 * against a real v2 database. Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import { createSchool, listSchools, schoolBySlug, setSchoolStatus } from "./schools.ts";
import {
  PLATFORM_INVITABLE,
  acceptInvite,
  checkInvite,
  createInvite,
  hashCode,
  invitableRoles,
  listInvites,
  newInviteCode,
  normaliseCode,
  revokeInvite,
  type Inviter,
} from "./invites.ts";
import { accountProfile, checkSignIn } from "../auth/sign-in.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;

const platformAdmin = { userId: randomUUID(), email: "ops@example.test" };
const platform: Inviter = { ...platformAdmin, schoolId: null, canInvite: PLATFORM_INVITABLE };
let admin: Inviter;
let registrar: Inviter;
let bursar: Inviter;

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
  await db.execute(sql`insert into auth.users (id) values (${platformAdmin.userId})`);
  await db.execute(sql`insert into users (id, email, platform_role) values (${platformAdmin.userId}, ${platformAdmin.email}, 'super_admin')`);
  admin = { userId: s.admin.userId, email: s.admin.email, schoolId: s.alpha, canInvite: invitableRoles("school_admin") };
  registrar = { userId: s.registrar.userId, email: s.registrar.email, schoolId: s.alpha, canInvite: invitableRoles("registrar") };
  bursar = { userId: s.bursar.userId, email: s.bursar.email, schoolId: s.alpha, canInvite: invitableRoles("bursar") };
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);

/** A Supabase Auth user (as signing in would create), with no app account yet. */
async function authUser(email: string) {
  const id = randomUUID();
  await db.execute(sql`insert into auth.users (id) values (${id})`);
  return { id, email };
}

// ---------------------------------------------------------------- codes and roles

test("codes: readable, normalised, hashed", () => {
  const code = newInviteCode();
  assert.match(code, /^[A-HJKMNP-Z2-9]{10}$/);
  assert.equal(normaliseCode(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `), code);
  assert.equal(hashCode(code.toLowerCase()), hashCode(code));
  assert.notEqual(hashCode(code), code);
});

test("roles: who may invite whom", () => {
  assert.deepEqual(invitableRoles("school_admin").sort(), ["bursar", "parent", "registrar", "school_admin", "staff", "teacher"]);
  assert.deepEqual(invitableRoles("registrar"), ["parent"]);
  assert.deepEqual(invitableRoles("bursar"), []);
  assert.deepEqual(invitableRoles("teacher"), []);
  assert.deepEqual(invitableRoles("parent"), []);
});

// ---------------------------------------------------------------- platform

test("platform: create a school, refuse a taken or malformed address, suspend and reactivate", async () => {
  const school = data(await createSchool(db, platformAdmin, { name: "Prudence High School", slug: "prudence-high", curriculum: "waec_neco" }));
  assert.equal(school.admins, 0);
  assert.equal(status(await createSchool(db, platformAdmin, { name: "Copy", slug: "prudence-high", curriculum: "waec_neco" })), 409);
  assert.equal(status(await createSchool(db, platformAdmin, { name: "Bad", slug: "Bad Slug", curriculum: "waec_neco" })), 400);
  assert.equal(status(await createSchool(db, platformAdmin, { name: "No curriculum", slug: "no-curr" })), 400);
  assert.deepEqual(await schoolBySlug(db, "prudence-high"), { name: "Prudence High School", slug: "prudence-high" });

  assert.equal(data(await setSchoolStatus(db, platformAdmin, { id: school.id, status: "suspended" })).status, "suspended");
  assert.equal(await schoolBySlug(db, "prudence-high"), null);
  assert.equal(data(await setSchoolStatus(db, platformAdmin, { id: school.id, status: "active" })).status, "active");
  assert.equal(status(await setSchoolStatus(db, platformAdmin, { id: randomUUID(), status: "active" })), 404);
  assert.ok((await listSchools(db)).some((x) => x.slug === "prudence-high"));

  const audited = await rows(db, sql`select action from audit_log where target_id = ${school.id} order by id`);
  assert.deepEqual(audited.map((a) => (a as { action: string }).action), ["schools.created", "schools.suspended", "schools.reactivated"]);
});

test("platform: the first school admin is invited, signs in and runs the school", async () => {
  const school = data(await createSchool(db, platformAdmin, { name: "Hilltop College", slug: "hilltop", curriculum: "cambridge" }));
  assert.equal(status(await createInvite(db, platform, { email: "head@hilltop.test", role: "teacher", schoolId: school.id })), 403);
  const invite = data(await createInvite(db, platform, { email: "Head@Hilltop.test", role: "school_admin", schoolId: school.id }));
  assert.equal(invite.email, "head@hilltop.test");
  assert.equal(invite.schoolSlug, "hilltop");

  const check = await checkInvite(db, invite.code.toLowerCase(), "HEAD@hilltop.test");
  assert.deepEqual(check, { ok: true, schoolName: "Hilltop College", schoolSlug: "hilltop", role: "school_admin" });

  const head = await authUser("head@hilltop.test");
  assert.equal(await checkSignIn(db, head), "no_account");
  assert.deepEqual(await acceptInvite(db, head, invite.code), { ok: true, schoolSlug: "hilltop", role: "school_admin" });
  assert.equal(await checkSignIn(db, head), "ok");
  assert.equal(await checkSignIn(db, head, { schoolSlug: "hilltop" }), "ok");
  assert.equal(await checkSignIn(db, head, { schoolSlug: "alpha" }), "wrong_school");

  const profile = await accountProfile(db, head.id);
  assert.equal(profile?.role, "school_admin");
  assert.equal(profile?.schoolSlug, "hilltop");
  assert.equal(profile?.schoolCurriculum, "cambridge");
  assert.equal((await listSchools(db)).find((x) => x.id === school.id)?.admins, 1);
  assert.equal((await listInvites(db, school.id, PLATFORM_INVITABLE))[0].status, "used");
});

// ---------------------------------------------------------------- school invites

test("invites: the school admin appoints staff; others can't, and nothing crosses schools", async () => {
  const teacherInvite = data(await createInvite(db, admin, { email: "new.teacher@example.test", role: "teacher", schoolId: s.beta }));
  assert.equal(teacherInvite.schoolSlug, (await rows<{ slug: string }>(db, sql`select slug from schools where id = ${s.alpha}`))[0].slug);

  assert.equal(status(await createInvite(db, registrar, { email: "x@example.test", role: "teacher" })), 403);
  assert.equal(status(await createInvite(db, bursar, { email: "x@example.test", role: "parent", studentIds: [s.ada] })), 403);
  assert.equal(status(await createInvite(db, admin, { email: "x@example.test", role: "student" })), 400);
  assert.equal(status(await createInvite(db, admin, { email: "not-an-email", role: "teacher" })), 400);
  assert.equal(status(await createInvite(db, admin, { email: s.teacher.email, role: "teacher" })), 409);
  assert.equal(status(await createInvite(db, admin, { email: s.betaTeacher.email, role: "teacher" })), 409);

  // The registrar can't see or revoke staff invites.
  assert.ok((await listInvites(db, s.alpha, registrar.canInvite)).every((i) => i.role === "parent"));
  assert.equal(status(await revokeInvite(db, registrar, teacherInvite.id)), 404);
  const betaAdmin: Inviter = { userId: s.betaAdmin.userId, schoolId: s.beta, canInvite: invitableRoles("school_admin") };
  assert.equal(status(await revokeInvite(db, betaAdmin, teacherInvite.id)), 404);
  assert.equal(data(await revokeInvite(db, admin, teacherInvite.id)).id, teacherInvite.id);
  assert.equal((await checkInvite(db, teacherInvite.code, "new.teacher@example.test")).ok, false);
});

test("invites: inviting again replaces the unused invite, so only the newest code works", async () => {
  const first = data(await createInvite(db, admin, { email: "resend@example.test", role: "bursar" }));
  const second = data(await createInvite(db, admin, { email: "resend@example.test", role: "bursar" }));
  assert.deepEqual(await checkInvite(db, first.code, "resend@example.test"), { ok: false, problem: "invalid" });
  assert.equal((await checkInvite(db, second.code, "resend@example.test")).ok, true);
  assert.equal((await listInvites(db, s.alpha, admin.canInvite)).filter((i) => i.email === "resend@example.test").length, 1);
});

test("invites: a parent invite links the children on acceptance, all at once", async () => {
  assert.equal(status(await createInvite(db, registrar, { email: "mum@example.test", role: "parent" })), 400);
  assert.equal(status(await createInvite(db, registrar, { email: "mum@example.test", role: "parent", studentIds: [s.betaStudent] })), 404);
  const invite = data(await createInvite(db, registrar, { email: "mum@example.test", role: "parent", studentIds: [s.ada, s.bayo] }));
  const listed = (await listInvites(db, s.alpha, registrar.canInvite)).find((i) => i.id === invite.id)!;
  assert.equal(listed.students.length, 2);
  assert.equal(listed.invitedBy, "Alpha Registrar");

  const mum = await authUser("mum@example.test");
  assert.equal((await acceptInvite(db, mum, invite.code)).ok, true);
  const kids = await rows<{ studentId: string }>(db, sql`select student_id as "studentId" from guardians where parent_user_id = ${mum.id} order by student_id`);
  assert.deepEqual(kids.map((k) => k.studentId).sort(), [s.ada, s.bayo].sort());
  const [verified] = await rows<{ verified: boolean }>(db, sql`select email_verified_at is not null as verified from users where id = ${mum.id}`);
  assert.equal(verified.verified, true);

  // A later invite for the same parent adds a child to the same membership.
  const another = await rows<{ id: string }>(db, sql`insert into students (school_id, admission_no, first_name, last_name)
    values (${s.alpha}, 'A-NEW', 'Chidi', 'Okafor') returning id`);
  const more = data(await createInvite(db, registrar, { email: "mum@example.test", role: "parent", studentIds: [another[0].id] }));
  assert.equal((await acceptInvite(db, mum, more.code)).ok, true);
  const [count] = await rows<{ n: number }>(db, sql`select count(*)::int as n from guardians where parent_user_id = ${mum.id}`);
  assert.equal(count.n, 3);
});

test("accepting: wrong email, reuse, expiry and suspension are refused without side effects", async () => {
  const invite = data(await createInvite(db, admin, { email: "careful@example.test", role: "staff" }));

  const impostor = await authUser("impostor@example.test");
  assert.deepEqual(await acceptInvite(db, impostor, invite.code), { ok: false, problem: "invalid" });
  assert.equal(await accountProfile(db, impostor.id), null);

  const real = await authUser("careful@example.test");
  assert.equal((await acceptInvite(db, real, invite.code)).ok, true);
  assert.equal((await acceptInvite(db, real, invite.code)).ok, true); // refreshing the callback is harmless
  const other = await authUser("careful@example.test");
  assert.deepEqual(await acceptInvite(db, other, invite.code), { ok: false, problem: "used" });
  assert.deepEqual(await checkInvite(db, invite.code, "careful@example.test"), { ok: false, problem: "used" });

  const late = data(await createInvite(db, admin, { email: "late@example.test", role: "staff" }, new Date(Date.now() - 8 * 86_400_000)));
  assert.deepEqual(await checkInvite(db, late.code, "late@example.test"), { ok: false, problem: "expired" });
  assert.deepEqual(await acceptInvite(db, await authUser("late@example.test"), late.code), { ok: false, problem: "expired" });

  const paused = data(await createInvite(db, { ...admin, schoolId: s.beta, userId: s.betaAdmin.userId }, { email: "paused@example.test", role: "staff" }));
  await db.execute(sql`update schools set status = 'suspended' where id = ${s.beta}`);
  assert.deepEqual(await acceptInvite(db, await authUser("paused@example.test"), paused.code), { ok: false, problem: "suspended" });
  assert.equal(status(await createInvite(db, { ...admin, schoolId: s.beta }, { email: "p2@example.test", role: "staff" })), 409);
  await db.execute(sql`update schools set status = 'active' where id = ${s.beta}`);
});

test("accepting: someone active at one school can't take a role at another", async () => {
  // Invite issued while they were free; they joined beta in the meantime.
  const invite = data(await createInvite(db, admin, { email: "mover@example.test", role: "teacher" }));
  const mover = await authUser("mover@example.test");
  await db.execute(sql`insert into users (id, email) values (${mover.id}, 'mover@example.test')`);
  await db.execute(sql`insert into memberships (school_id, user_id, role) values (${s.beta}, ${mover.id}, 'staff')`);

  assert.deepEqual(await acceptInvite(db, mover, invite.code), { ok: false, problem: "taken" });
  const roles = await rows<{ schoolId: string }>(db, sql`select school_id as "schoolId" from memberships where user_id = ${mover.id}`);
  assert.deepEqual(roles.map((r) => r.schoolId), [s.beta]);
  assert.equal((await checkInvite(db, invite.code, "mover@example.test")).ok, true); // still unused

  // Once beta ends it, the same invite works and the old role stays ended.
  await db.execute(sql`update memberships set status = 'left' where user_id = ${mover.id}`);
  assert.equal((await acceptInvite(db, mover, invite.code)).ok, true);
  assert.equal((await accountProfile(db, mover.id))?.schoolId, s.alpha);
});

test("accepting: a returning teacher gets their old membership back", async () => {
  await db.execute(sql`update memberships set status = 'left' where id = ${s.teacher2.membershipId}`);
  const invite = data(await createInvite(db, admin, { email: s.teacher2.email, role: "teacher" }));
  assert.equal((await acceptInvite(db, { id: s.teacher2.userId, email: s.teacher2.email }, invite.code)).ok, true);
  const [m] = await rows<{ id: string; status: string }>(db, sql`select id, status from memberships where user_id = ${s.teacher2.userId}`);
  assert.deepEqual(m, { id: s.teacher2.membershipId, status: "active" });
});

/**
 * M2 step 5 (#15, #27): the registrar's tools against a real v2 database:
 * parent links, and promotion into a new session. Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import { linkGuardian, listParents, unlinkGuardian, updateGuardian } from "./guardians.ts";
import { enrolStudents, promotionView, setStudentsStatus } from "./enrolment.ts";
import { listStudents } from "./students.ts";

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
const actions = async (targetId: string) =>
  (await rows<{ action: string }>(db, sql`select action from audit_log where target_id = ${targetId} order by id`)).map((a) => a.action);
const childNames = async (parentUserId: string) =>
  (data(await listStudents(db, { ...s.parent, userId: parentUserId }, "children"))).map((c) => c.firstName);

// ---------------------------------------------------------------- parent links

test("guardians: the registrar sees their school's parents with their children", async () => {
  const parents = await listParents(db, s.registrar);
  assert.equal(parents.length, 1);
  assert.equal(parents[0].userId, s.parent.userId);
  assert.deepEqual(parents[0].children.map((c) => c.admissionNo), ["A/001"]);
  assert.deepEqual(await listParents(db, s.betaAdmin), []);
});

test("guardians: linking a sibling lets the parent see them, and is audited", async () => {
  const linked = data(await linkGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo, relationship: "Mother" }));
  assert.deepEqual(linked.children.map((c) => [c.name, c.relationship]), [["Bayo Ade", "Mother"], ["Ada Obi", null]]);
  assert.deepEqual((await childNames(s.parent.userId)).sort(), ["Ada", "Bayo"]);
  assert.deepEqual(await actions(s.bayo), ["guardian.linked"]);

  assert.equal(status(await linkGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo })), 409);
});

test("guardians: only this school's parents and students can be linked", async () => {
  assert.equal(status(await linkGuardian(db, s.registrar, { parentUserId: s.teacher.userId, studentId: s.bayo })), 404);
  assert.equal(status(await linkGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.betaStudent })), 404);
  assert.equal(status(await linkGuardian(db, s.betaAdmin, { parentUserId: s.parent.userId, studentId: s.betaStudent })), 404);
  assert.equal(status(await linkGuardian(db, s.registrar, { parentUserId: "nope", studentId: s.bayo })), 400);
});

test("guardians: the relationship can be changed or cleared", async () => {
  const changed = data(await updateGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo, relationship: "Aunt" }));
  assert.equal(changed.children.find((c) => c.studentId === s.bayo)!.relationship, "Aunt");
  const cleared = data(await updateGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo, relationship: null }));
  assert.equal(cleared.children.find((c) => c.studentId === s.bayo)!.relationship, null);
  assert.equal(status(await updateGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo })), 400);
  assert.equal(status(await updateGuardian(db, s.betaAdmin, { parentUserId: s.parent.userId, studentId: s.bayo, relationship: "x" })), 404);
});

test("guardians: unlinking removes access, keeps the parent, and is audited", async () => {
  assert.equal(status(await unlinkGuardian(db, s.betaAdmin, { parentUserId: s.parent.userId, studentId: s.bayo })), 404);
  const after = data(await unlinkGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo }));
  assert.deepEqual(after.children.map((c) => c.studentId), [s.ada]);
  assert.deepEqual(await childNames(s.parent.userId), ["Ada"]);
  assert.deepEqual(await actions(s.bayo), ["guardian.linked", "guardian.unlinked"]);
  assert.equal(status(await unlinkGuardian(db, s.registrar, { parentUserId: s.parent.userId, studentId: s.bayo })), 404);
  assert.equal((await listParents(db, s.registrar)).length, 1);
});

// ---------------------------------------------------------------- promotion

test("promotion: nothing waits while everyone is enrolled this session", async () => {
  const view = await promotionView(db, s.registrar);
  assert.equal(view.currentSession?.name, "2026/2027");
  assert.equal(view.previousSession, null);
  assert.deepEqual(view.waiting, []);
});

test("promotion: a new current session leaves everyone waiting, with last session's class", async () => {
  await db.execute(sql`update academic_sessions set is_current = false where school_id = ${s.alpha}`);
  await db.execute(sql`insert into academic_sessions (school_id, name, starts_on, ends_on, is_current)
                       values (${s.alpha}, '2027/2028', '2027-09-06', '2028-07-21', true)`);
  const view = await promotionView(db, s.registrar);
  assert.equal(view.currentSession?.name, "2027/2028");
  assert.equal(view.previousSession?.name, "2026/2027");
  assert.deepEqual(view.waiting.map((w) => [w.name, w.lastClassName]), [["Ada Obi", "JSS 1 Gold"], ["Bayo Ade", "JSS 2 Blue"]]);
});

test("promotion: enrolling moves students into this session's class; last session is kept", async () => {
  assert.deepEqual(data(await enrolStudents(db, s.registrar, { studentIds: [s.ada, s.ada], classId: s.jss2 })), { enrolled: 1 });
  const view = await promotionView(db, s.registrar);
  assert.deepEqual(view.waiting.map((w) => w.name), ["Bayo Ade"]);
  const ada = data(await listStudents(db, s.registrar, "school")).find((x) => x.id === s.ada)!;
  assert.equal(ada.className, "JSS 2 Blue");
  const history = await rows<{ n: number }>(db, sql`select count(*)::int as n from enrollments where student_id = ${s.ada}`);
  assert.equal(history[0].n, 2);

  // Enrolling again this session moves them rather than failing.
  data(await enrolStudents(db, s.registrar, { studentIds: [s.ada], classId: s.jss1 }));
  assert.equal(data(await listStudents(db, s.registrar, "school")).find((x) => x.id === s.ada)!.className, "JSS 1 Gold");
});

test("promotion: leavers are marked graduated, stop waiting, and can't be enrolled", async () => {
  assert.deepEqual(data(await setStudentsStatus(db, s.registrar, { studentIds: [s.bayo], status: "graduated" })), { updated: 1 });
  assert.deepEqual((await promotionView(db, s.registrar)).waiting, []);
  assert.equal(status(await enrolStudents(db, s.registrar, { studentIds: [s.bayo], classId: s.jss2 })), 409);

  data(await setStudentsStatus(db, s.registrar, { studentIds: [s.bayo], status: "active" }));
  assert.deepEqual((await promotionView(db, s.registrar)).waiting.map((w) => w.name), ["Bayo Ade"]);
});

test("promotion: other schools' students and classes, bad input, and no current session are refused", async () => {
  assert.equal(status(await enrolStudents(db, s.registrar, { studentIds: [s.bayo, s.betaStudent], classId: s.jss2 })), 404);
  assert.equal(status(await enrolStudents(db, s.registrar, { studentIds: [s.bayo], classId: s.betaClass })), 404);
  assert.equal(status(await setStudentsStatus(db, s.registrar, { studentIds: [s.betaStudent], status: "withdrawn" })), 404);
  assert.equal(status(await enrolStudents(db, s.registrar, { studentIds: [], classId: s.jss2 })), 400);
  assert.equal(status(await setStudentsStatus(db, s.registrar, { studentIds: [s.bayo], status: "expelled" })), 400);
  assert.equal(status(await setStudentsStatus(db, s.registrar, { studentIds: [s.bayo] })), 400);
  assert.equal(status(await enrolStudents(db, s.betaAdmin, { studentIds: [s.betaStudent], classId: s.betaClass })), 409);
  assert.deepEqual(await promotionView(db, s.betaAdmin), { currentSession: null, previousSession: null, waiting: [] });

  // Nothing above changed Bayo.
  const [bayo] = await rows<{ status: string; n: number }>(db, sql`
    select status, (select count(*)::int from enrollments where student_id = ${s.bayo}) as n from students where id = ${s.bayo}`);
  assert.deepEqual(bayo, { status: "active", n: 1 });
});

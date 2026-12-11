/**
 * M2 step 4 (#15, #27): the school admin's tools against a real v2
 * database: staff, sessions and terms, subjects and teaching assignments,
 * and the assessment scheme. Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import { DEFAULT_SCHEME } from "./assessment.ts";
import { listStaff, updateStaff } from "./staff.ts";
import { createSession, createTerm, deleteSession, deleteTerm, listSessions, updateSession, updateTerm } from "./sessions.ts";
import { addAssignment, createSubject, deleteSubject, listAssignments, listSubjects, removeAssignment, updateSubject } from "./subjects.ts";
import { getScheme, resetScheme, saveScheme } from "./schemes.ts";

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

// ---------------------------------------------------------------- staff

test("staff: the admin sees staff only, from their own school", async () => {
  const staff = await listStaff(db, s.admin);
  assert.deepEqual(staff.map((m) => m.role), ["school_admin", "registrar", "bursar", "teacher", "teacher"]);
  const teacherOne = staff.find((m) => m.id === s.teacher.membershipId)!;
  assert.equal(teacherOne.assignments, 1);
  assert.equal(teacherOne.formClasses, 1);
  assert.ok(!staff.some((m) => m.userId === s.betaAdmin.userId));
});

test("staff: nobody changes their own role, and other schools' staff are out of reach", async () => {
  assert.equal(status(await updateStaff(db, s.admin, { id: s.admin.membershipId, role: "teacher" })), 400);
  assert.equal(status(await updateStaff(db, s.admin, { id: s.betaTeacher.membershipId, status: "suspended" })), 404);
  assert.equal(status(await updateStaff(db, s.admin, { id: s.parent.membershipId, role: "staff" })), 404);
  assert.equal(status(await updateStaff(db, s.admin, { id: s.registrar.membershipId, role: "parent" })), 400);
  assert.equal(status(await updateStaff(db, s.admin, { id: s.registrar.membershipId })), 400);
});

test("staff: a teacher who becomes staff loses their classes; suspension keeps them", async () => {
  const suspended = data(await updateStaff(db, s.admin, { id: s.teacher.membershipId, status: "suspended" }));
  assert.equal(suspended.status, "suspended");
  assert.equal(suspended.assignments, 1);
  data(await updateStaff(db, s.admin, { id: s.teacher.membershipId, status: "active" }));

  const moved = data(await updateStaff(db, s.admin, { id: s.teacher.membershipId, role: "staff" }));
  assert.equal(moved.role, "staff");
  assert.equal(moved.assignments, 0);
  assert.equal(moved.formClasses, 0);
  const [cls] = await rows<{ form: string | null }>(db, sql`select form_teacher_id as form from classes where id = ${s.jss1}`);
  assert.equal(cls.form, null);
  assert.deepEqual(await actions(s.teacher.membershipId), ["staff.suspended", "staff.reactivated", "staff.role_changed"]);

  // Back to teacher for the tests below.
  data(await updateStaff(db, s.admin, { id: s.teacher.membershipId, role: "teacher" }));
});

test("staff: removing someone ends the membership; reactivating is refused if they're active elsewhere", async () => {
  const removed = data(await updateStaff(db, s.admin, { id: s.teacher2.membershipId, status: "left" }));
  assert.equal(removed.status, "left");
  assert.ok(!(await listStaff(db, s.admin)).some((m) => m.id === s.teacher2.membershipId));
  assert.ok((await listStaff(db, s.admin, { includeLeft: true })).some((m) => m.id === s.teacher2.membershipId));
  assert.equal(status(await updateStaff(db, s.admin, { id: s.teacher2.membershipId, role: "bursar" })), 409);

  await db.execute(sql`insert into memberships (school_id, user_id, role) values (${s.beta}, ${s.teacher2.userId}, 'teacher')`);
  assert.equal(status(await updateStaff(db, s.admin, { id: s.teacher2.membershipId, status: "active" })), 409);
});

// ---------------------------------------------------------------- sessions and terms

test("sessions: create, name and date rules, one current at a time", async () => {
  assert.equal(status(await createSession(db, s.admin, { name: "2027/2029", startsOn: "2027-09-06", endsOn: "2028-07-21" })), 400);
  assert.equal(status(await createSession(db, s.admin, { name: "2027-2028", startsOn: "2027-09-06", endsOn: "2028-07-21" })), 400);
  assert.equal(status(await createSession(db, s.admin, { name: "2027/2028", startsOn: "2028-07-21", endsOn: "2027-09-06" })), 400);
  assert.equal(status(await createSession(db, s.admin, { name: "2026/2027", startsOn: "2026-09-07", endsOn: "2027-07-23" })), 409);

  const next = data(await createSession(db, s.admin, { name: "2027/2028", startsOn: "2027-09-06", endsOn: "2028-07-21" }));
  assert.equal(next.isCurrent, false);
  assert.equal(next.enrolled, 0);
  const current = (await listSessions(db, s.admin)).find((x) => x.isCurrent)!;
  assert.equal(current.id, s.session);
  assert.equal(current.enrolled, 2);
  assert.equal((await listSessions(db, s.betaAdmin)).length, 0);
});

test("terms: inside their session, no overlaps, current only in the current session", async () => {
  const add = (input: object) => createTerm(db, s.admin, { sessionId: s.session, ...input });
  data(await add({ number: 1, startsOn: "2026-09-07", endsOn: "2026-12-18", current: true }));
  assert.equal(status(await add({ number: 1, startsOn: "2027-01-05", endsOn: "2027-04-02" })), 409);
  assert.equal(status(await add({ number: 2, startsOn: "2026-12-01", endsOn: "2027-04-02" })), 400); // overlaps term 1
  assert.equal(status(await add({ number: 2, startsOn: "2027-01-05", endsOn: "2027-09-02" })), 400); // past the session
  assert.equal(status(await add({ number: 2, startsOn: "2027-04-02", endsOn: "2027-01-05" })), 400); // backwards
  assert.equal(status(await add({ number: 4, startsOn: "2027-01-05", endsOn: "2027-04-02" })), 400);
  const session = data(await add({ number: 2, startsOn: "2027-01-05", endsOn: "2027-04-02" }));
  assert.deepEqual(session.terms.map((t) => [t.label, t.isCurrent]), [["First term, 2026/2027", true], ["Second term, 2026/2027", false]]);

  const second = session.terms[1];
  const moved = data(await updateTerm(db, s.admin, { id: second.id, current: true }));
  assert.deepEqual(moved.terms.map((t) => t.isCurrent), [false, true]);

  const next = (await listSessions(db, s.admin)).find((x) => x.name === "2027/2028")!;
  const nextTerm = data(await createTerm(db, s.admin, { sessionId: next.id, number: 1, startsOn: "2027-09-06", endsOn: "2027-12-17" })).terms[0];
  assert.equal(status(await updateTerm(db, s.admin, { id: nextTerm.id, current: true })), 409);
  assert.equal(status(await updateSession(db, s.admin, { id: s.session, startsOn: "2026-10-01" })), 409); // term 1 would fall outside
});

test("sessions: making a new session current ends the old current term; deleting needs an empty session", async () => {
  const next = (await listSessions(db, s.admin)).find((x) => x.name === "2027/2028")!;
  assert.equal(status(await deleteSession(db, s.admin, s.session)), 409); // current

  const promoted = data(await updateSession(db, s.admin, { id: next.id, current: true }));
  assert.equal(promoted.isCurrent, true);
  const all = await listSessions(db, s.admin);
  assert.equal(all.filter((x) => x.isCurrent).length, 1);
  assert.ok(all.flatMap((x) => x.terms).every((t) => !t.isCurrent));
  assert.deepEqual((await actions(next.id)).slice(-1), ["sessions.made_current"]);

  assert.equal(status(await deleteSession(db, s.admin, s.session)), 409); // students enrolled
  data(await updateSession(db, s.admin, { id: s.session, current: true })); // put it back

  // A term with marks can't go; an unused one can.
  const old = all.find((x) => x.id === s.session)!;
  await db.execute(sql`insert into scores (school_id, student_id, subject_id, term_id, component, score)
                       values (${s.alpha}, ${s.ada}, ${s.maths}, ${old.terms[0].id}, 'ca1', 15)`);
  const refused = await deleteTerm(db, s.admin, old.terms[0].id);
  assert.equal(status(refused), 409);
  assert.match(refused.ok ? "" : refused.error, /marks/);
  const spare = data(await createSession(db, s.admin, { name: "2030/2031", startsOn: "2030-09-02", endsOn: "2031-07-18" }));
  const spareTerm = data(await createTerm(db, s.admin, { sessionId: spare.id, number: 1, startsOn: "2030-09-02", endsOn: "2030-12-13" })).terms[0];
  assert.equal(data(await deleteTerm(db, s.admin, spareTerm.id)).id, spareTerm.id);
  assert.equal(data(await deleteSession(db, s.admin, spare.id)).id, spare.id);
});

// ---------------------------------------------------------------- subjects and assignments

test("subjects: unique per school, renamed freely, deleted only without marks", async () => {
  const english = data(await createSubject(db, s.admin, { name: "English Language", code: "ENG" }));
  assert.equal(status(await createSubject(db, s.admin, { name: "english language" })), 409);
  data(await createSubject(db, s.betaAdmin, { name: "English Language" })); // another school may
  assert.equal(data(await updateSubject(db, s.admin, { id: english.id, name: "English" })).name, "English");
  assert.equal(status(await updateSubject(db, s.betaAdmin, { id: english.id, name: "Hijack" })), 404);

  const maths = (await listSubjects(db, s.admin)).find((x) => x.id === s.maths)!;
  assert.equal(maths.hasMarks, true);
  assert.equal(status(await deleteSubject(db, s.admin, s.maths)), 409);
  assert.equal(data(await deleteSubject(db, s.admin, english.id)).id, english.id);
});

test("assignments: active teachers only, no duplicates, nothing across schools", async () => {
  const physics = data(await createSubject(db, s.admin, { name: "Physics" }));
  const added = data(await addAssignment(db, s.admin, { teacherId: s.teacher.membershipId, classId: s.jss2, subjectId: physics.id }));
  assert.equal(added.className, "JSS 2 Blue");
  assert.equal(added.teacherName, "Teacher One");
  assert.equal(status(await addAssignment(db, s.admin, { teacherId: s.teacher.membershipId, classId: s.jss2, subjectId: physics.id })), 409);
  assert.equal(status(await addAssignment(db, s.admin, { teacherId: s.registrar.membershipId, classId: s.jss2, subjectId: physics.id })), 400);
  assert.equal(status(await addAssignment(db, s.admin, { teacherId: s.teacher2.membershipId, classId: s.jss2, subjectId: physics.id })), 400); // left
  assert.equal(status(await addAssignment(db, s.admin, { teacherId: s.teacher.membershipId, classId: s.betaClass, subjectId: physics.id })), 404);
  assert.equal(status(await addAssignment(db, s.betaAdmin, { teacherId: s.teacher.membershipId, classId: s.jss2, subjectId: physics.id })), 400);

  assert.deepEqual((await listAssignments(db, s.admin, { classId: s.jss2 })).map((a) => a.subjectName), ["Physics"]);
  assert.equal(status(await removeAssignment(db, s.betaAdmin, added.id)), 404);
  assert.equal(data(await removeAssignment(db, s.admin, added.id)).id, added.id);
  assert.deepEqual(await actions(added.id), ["assignments.added", "assignments.removed"]);
});

// ---------------------------------------------------------------- assessment scheme

const FIVE_GRADES = [
  { grade: "A", min: 70, remark: "Excellent" },
  { grade: "B", min: 60 },
  { grade: "C", min: 50 },
  { grade: "D", min: 45 },
  { grade: "F", min: 0 },
];

test("scheme: platform default until the school sets one; grades can change despite marks", async () => {
  const start = data(await getScheme(db, s.admin, null));
  assert.equal(start.source, "platform");
  assert.deepEqual(start.scheme, DEFAULT_SCHEME);
  assert.equal(start.componentsLocked, true); // the mark inserted above is in a session following the default

  const regraded = data(await saveScheme(db, s.admin, { components: DEFAULT_SCHEME.components, gradeBoundaries: FIVE_GRADES }));
  assert.equal(regraded.source, "school");
  assert.deepEqual(regraded.scheme.gradeBoundaries.map((b) => b.grade), ["A", "B", "C", "D", "F"]);

  const reweighted = await saveScheme(db, s.admin, {
    components: [{ key: "ca", label: "CA", max: 40 }, { key: "exam", label: "Exam", max: 60 }],
    gradeBoundaries: FIVE_GRADES,
  });
  assert.equal(status(reweighted), 409);
  assert.equal(status(await saveScheme(db, s.admin, { components: [], gradeBoundaries: FIVE_GRADES })), 400);
  assert.equal(data(await getScheme(db, s.registrar, s.session)).source, "school");
});

test("scheme: a session without marks can mark differently; resetting respects marks", async () => {
  const next = (await listSessions(db, s.admin)).find((x) => x.name === "2027/2028")!;
  const own = data(await saveScheme(db, s.admin, {
    sessionId: next.id,
    components: [{ key: "ca", label: "CA", max: 40 }, { key: "exam", label: "Exam", max: 60 }],
    gradeBoundaries: FIVE_GRADES,
  }));
  assert.equal(own.source, "session");
  assert.equal(own.componentsLocked, false);
  assert.equal(data(await getScheme(db, s.admin, s.session)).source, "school"); // the old session is unaffected

  assert.equal(data(await resetScheme(db, s.admin, next.id)).source, "school");
  // The school default marks the same components as the platform's, so dropping it is allowed despite marks.
  assert.equal(data(await resetScheme(db, s.admin, null)).source, "platform");
  assert.equal(status(await getScheme(db, s.betaAdmin, next.id)), 404);
  assert.deepEqual((await actions(s.alpha)).filter((a) => a.startsWith("scheme.")), ["scheme.saved", "scheme.reset"]);
});

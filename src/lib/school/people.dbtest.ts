/**
 * M2 step 2b, group 1 (#15): classes, students, teachers and schools against
 * a real v2 database. Run with `npm run test:db` (needs the rehearsal
 * Postgres; see test-db.ts). The isolation promises from docs/m2-plan.md §4:
 * school A can't see school B, a teacher only their classes, a parent only
 * their children, a student only themself.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import { studentScopeQuery } from "../auth/scope-sql.ts";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Actor, type Db } from "./common.ts";
import { createClass, deleteClass, listClasses, updateClass } from "./classes.ts";
import { createStudent, deleteStudent, listStudents, ownStudentRecord, updateStudent } from "./students.ts";
import { listTeachers, ownTeacherRecord, removeTeacher } from "./teachers.ts";
import { listSchools } from "./schools.ts";

let db: Db;
let client: Awaited<ReturnType<typeof freshDatabase>>["client"];
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;

before(async () => {
  ({ db, client, close } = await freshDatabase());
  s = await seed(db);
});
after(() => close());

const names = (list: { name: string }[]) => list.map((c) => c.name).sort();
const firstNames = (list: { firstName: string }[]) => list.map((x) => x.firstName).sort();
const data = <T>(r: { ok: true; data: T } | { ok: false; error: string }): T => {
  if (!r.ok) assert.fail(`expected success, got: ${r.error}`);
  return r.data;
};

// ---------------------------------------------------------------- reading, by scope

test("classes: each scope reaches exactly its classes", async () => {
  assert.deepEqual(names(await listClasses(db, s.admin, "school")), ["JSS 1 Gold", "JSS 2 Blue"]);
  assert.deepEqual(names(await listClasses(db, s.teacher, "assigned")), ["JSS 1 Gold"]);
  assert.deepEqual(names(await listClasses(db, s.teacher2, "assigned")), []);
  assert.deepEqual(names(await listClasses(db, s.parent, "children")), ["JSS 1 Gold"]);
  assert.deepEqual(names(await listClasses(db, s.studentActor, "self")), ["JSS 1 Gold"]);
  assert.deepEqual(names(await listClasses(db, s.betaAdmin, "school")), ["SS 1"]);
});

test("classes: the list shows form teacher and this session's head count", async () => {
  const jss1 = (await listClasses(db, s.admin, "school")).find((c) => c.id === s.jss1)!;
  assert.equal(jss1.formTeacherName, "Teacher One");
  assert.equal(jss1.studentCount, 1);
});

test("students: each scope reaches exactly its students", async () => {
  assert.deepEqual(firstNames(data(await listStudents(db, s.admin, "school"))), ["Ada", "Bayo"]);
  assert.deepEqual(firstNames(data(await listStudents(db, s.bursar, "school"))), ["Ada", "Bayo"]);
  assert.deepEqual(firstNames(data(await listStudents(db, s.teacher, "assigned"))), ["Ada"]);
  assert.deepEqual(firstNames(data(await listStudents(db, s.teacher2, "assigned"))), []);
  assert.deepEqual(firstNames(data(await listStudents(db, s.parent, "children"))), ["Ada"]);
  assert.deepEqual(firstNames(data(await listStudents(db, s.studentActor, "self"))), ["Ada"]);
  assert.deepEqual(firstNames(data(await listStudents(db, s.betaAdmin, "school"))), ["Chi"]);
});

test("students: every list agrees with the point check used everywhere else (canAccessStudent)", async () => {
  const cases: [Actor, Scope][] = [
    [s.admin, "school"], [s.teacher, "assigned"], [s.teacher2, "assigned"],
    [s.parent, "children"], [s.studentActor, "self"], [s.betaAdmin, "school"],
  ];
  const all = [s.ada, s.bayo, s.betaStudent];
  for (const [actor, scope] of cases) {
    const listed = new Set(data(await listStudents(db, actor, scope)).map((x) => x.id));
    for (const id of all) {
      const q = studentScopeQuery(scope, id, actor);
      const allowed = await client.unsafe(q.text, q.params);
      assert.equal(listed.has(id), allowed.length > 0, `${scope} list vs point check for ${id}`);
    }
  }
});

test("students: a class roster outside the caller's reach is not found, not empty", async () => {
  assert.equal(data(await listStudents(db, s.teacher, "assigned", s.jss1)).length, 1);
  const otherClass = await listStudents(db, s.teacher, "assigned", s.jss2);
  assert.equal(!otherClass.ok && otherClass.status, 404);
  const otherSchool = await listStudents(db, s.admin, "school", s.betaClass);
  assert.equal(!otherSchool.ok && otherSchool.status, 404);
  const garbage = await listStudents(db, s.admin, "school", "not-an-id");
  assert.equal(!garbage.ok && garbage.status, 400);
});

test("students: a student's own record; nobody else's", async () => {
  assert.equal((await ownStudentRecord(db, s.studentActor))?.firstName, "Ada");
  assert.equal(await ownStudentRecord(db, s.parent), null);
});

// ---------------------------------------------------------------- managing students

test("students: admitting enrols in the current session's class", async () => {
  const created = data(
    await createStudent(db, s.registrar, {
      admissionNo: " A/010 ", firstName: "Chidi", lastName: "Nwosu", dateOfBirth: "2014-03-02", classId: s.jss2,
    }),
  );
  assert.equal(created.admissionNo, "A/010");
  assert.equal(created.className, "JSS 2 Blue");
  assert.equal(created.dateOfBirth, "2014-03-02");
});

test("students: admission numbers are unique per school, ignoring case", async () => {
  const dup = await createStudent(db, s.admin, { admissionNo: "a/001", firstName: "X", lastName: "Y", classId: s.jss1 });
  assert.equal(!dup.ok && dup.status, 409);
  assert.match(!dup.ok ? dup.error : "", /admission number/);
});

test("students: can't admit into another school's class, or without a current session", async () => {
  const wrongClass = await createStudent(db, s.admin, { admissionNo: "A/011", firstName: "X", lastName: "Y", classId: s.betaClass });
  assert.equal(!wrongClass.ok && wrongClass.status, 404);
  const noSession = await createStudent(db, s.betaAdmin, { admissionNo: "B/002", firstName: "X", lastName: "Y", classId: s.betaClass });
  assert.equal(!noSession.ok && noSession.status, 409);
});

test("students: bad input is a 400 with a reason, never a 500", async () => {
  for (const [body, pattern] of [
    [{ firstName: "X", lastName: "Y", classId: s.jss1 }, /admissionNo is required/],
    [{ admissionNo: "Z", firstName: "X", lastName: "Y", classId: "nope" }, /classId must be a valid id/],
    [{ admissionNo: "Z", firstName: "X", lastName: "Y", classId: s.jss1, dateOfBirth: "02/03/2014" }, /date like/],
    [{ admissionNo: "Z", firstName: 7, lastName: "Y", classId: s.jss1 }, /firstName must be text/],
    [null, /JSON object/],
  ] as const) {
    const r = await createStudent(db, s.admin, body);
    assert.equal(!r.ok && r.status, 400, JSON.stringify(body));
    assert.match(!r.ok ? r.error : "", pattern);
  }
});

test("students: moving class changes this session's enrolment, not a second one", async () => {
  const moved = data(await updateStudent(db, s.admin, { id: s.bayo, classId: s.jss1, status: "active" }));
  assert.equal(moved.className, "JSS 1 Gold");
  const [{ n }] = await rows<{ n: number }>(db, sql`select count(*)::int as n from enrollments where student_id = ${s.bayo}`);
  assert.equal(n, 1);
  // Teacher One now reaches Bayo through JSS 1 Gold.
  assert.deepEqual(firstNames(data(await listStudents(db, s.teacher, "assigned"))), ["Ada", "Bayo"]);
  data(await updateStudent(db, s.admin, { id: s.bayo, classId: s.jss2 }));
});

test("students: another school's student is not found; unknown status is refused", async () => {
  const other = await updateStudent(db, s.admin, { id: s.betaStudent, firstName: "Hacked" });
  assert.equal(!other.ok && other.status, 404);
  const badStatus = await updateStudent(db, s.admin, { id: s.ada, status: "expelled" });
  assert.equal(!badStatus.ok && badStatus.status, 400);
});

test("students: deleting is only for records with no history", async () => {
  const fresh = data(await createStudent(db, s.admin, { admissionNo: "A/020", firstName: "Temp", lastName: "Record", classId: s.jss1 }));
  await db.execute(sql`insert into attendance (school_id, student_id, date, status) values (${s.alpha}, ${fresh.id}, '2026-09-08', 'present')`);
  const refused = await deleteStudent(db, s.admin, fresh.id);
  assert.equal(!refused.ok && refused.status, 409);
  assert.match(!refused.ok ? refused.error : "", /withdrawn/);

  await db.execute(sql`delete from attendance where student_id = ${fresh.id}`);
  assert.deepEqual(data(await deleteStudent(db, s.admin, fresh.id)), { id: fresh.id });
  const cross = await deleteStudent(db, s.admin, s.betaStudent);
  assert.equal(!cross.ok && cross.status, 404);
});

// ---------------------------------------------------------------- managing classes

test("classes: create names the class from level and arm; names are unique per school", async () => {
  const c = data(await createClass(db, s.admin, { level: "SS 1", arm: "Science", capacity: 40, formTeacherId: s.teacher2.membershipId }));
  assert.equal(c.name, "SS 1 Science");
  assert.equal(c.formTeacherName, "Teacher Two");
  const dup = await createClass(db, s.admin, { level: "SS 1", arm: "Science" });
  assert.equal(!dup.ok && dup.status, 409);
  // Beta already has "SS 1" with no arm; alpha may too.
  data(await createClass(db, s.admin, { level: "SS 1" }));
});

test("classes: the form teacher must be an active teacher in the same school", async () => {
  for (const formTeacherId of [s.betaTeacher.membershipId, s.bursar.membershipId]) {
    const r = await createClass(db, s.admin, { level: "SS 2", formTeacherId });
    assert.equal(!r.ok && r.status, 400);
  }
});

test("classes: update recomputes the name; clearing the form teacher works", async () => {
  const c = data(await createClass(db, s.admin, { level: "SS 3", arm: "Arts", formTeacherId: s.teacher2.membershipId }));
  const renamed = data(await updateClass(db, s.admin, { id: c.id, arm: "Commercial", formTeacherId: null }));
  assert.equal(renamed.name, "SS 3 Commercial");
  assert.equal(renamed.formTeacherId, null);
  const cross = await updateClass(db, s.admin, { id: s.betaClass, level: "Hacked" });
  assert.equal(!cross.ok && cross.status, 404);
});

test("classes: a class with enrolments can't be deleted; an empty one can", async () => {
  const busy = await deleteClass(db, s.admin, s.jss2);
  assert.equal(!busy.ok && busy.status, 409);
  const empty = data(await createClass(db, s.admin, { level: "Basic 6" }));
  assert.deepEqual(data(await deleteClass(db, s.admin, empty.id)), { id: empty.id });
  const cross = await deleteClass(db, s.admin, s.betaClass);
  assert.equal(!cross.ok && cross.status, 404);
});

// ---------------------------------------------------------------- teachers and schools

test("teachers: the list shows assignments and form classes, school by school", async () => {
  const list = await listTeachers(db, s.admin);
  const t1 = list.find((t) => t.id === s.teacher.membershipId)!;
  assert.deepEqual(t1.assignments.map((a) => `${a.className}/${a.subjectName}`), ["JSS 1 Gold/Mathematics"]);
  assert.deepEqual(t1.formClasses.map((c) => c.name), ["JSS 1 Gold"]);
  assert.ok(!list.some((t) => t.id === s.betaTeacher.membershipId));
  assert.equal((await ownTeacherRecord(db, s.teacher))?.id, s.teacher.membershipId);
});

test("teachers: removing ends the membership, clears assignments and form classes, and is audited", async () => {
  assert.equal((await removeTeacher(db, s.admin, s.admin.membershipId)).ok, false);
  const cross = await removeTeacher(db, s.admin, s.betaTeacher.membershipId);
  assert.equal(!cross.ok && cross.status, 404);
  const notTeacher = await removeTeacher(db, s.admin, s.bursar.membershipId);
  assert.equal(!notTeacher.ok && notTeacher.status, 404);

  data(await removeTeacher(db, s.admin, s.teacher.membershipId));
  const [m] = await rows<{ status: string }>(db, sql`select status from memberships where id = ${s.teacher.membershipId}`);
  assert.equal(m.status, "left");
  assert.deepEqual(await listClasses(db, s.teacher, "assigned"), []);
  const jss1 = (await listClasses(db, s.admin, "school")).find((c) => c.id === s.jss1)!;
  assert.equal(jss1.formTeacherId, null);
  const audit = await rows<{ action: string; actor_id: string }>(
    db, sql`select action, actor_id from audit_log where target_id = ${s.teacher.membershipId}`);
  assert.deepEqual(audit, [{ action: "teacher.removed", actor_id: s.admin.userId }]);
  const again = await removeTeacher(db, s.admin, s.teacher.membershipId);
  assert.equal(!again.ok && again.status, 404);
});

test("schools: the platform list counts active members and students", async () => {
  const list = await listSchools(db);
  assert.deepEqual(list.map((x) => x.slug), ["alpha", "beta"]);
  assert.equal(list.find((x) => x.slug === "beta")!.students, 1);
});

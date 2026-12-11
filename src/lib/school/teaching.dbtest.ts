/**
 * M2 step 5 (#15): the teacher's reach and the class register, against a
 * real v2 database. Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import type postgres from "postgres";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Actor, type Db, type Result } from "./common.ts";
import { classScopeQuery, studentScopeQuery } from "../auth/scope-sql.ts";
import { listClasses } from "./classes.ts";
import { listStudents } from "./students.ts";
import { markRegister, register } from "./attendance.ts";
import { scoreSheet } from "./scores.ts";
import { ownTeacherRecord } from "./teachers.ts";

let db: Db;
let client: postgres.Sql;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;
let term: string;

before(async () => {
  ({ db, client, close } = await freshDatabase());
  s = await seed(db);
  [{ id: term }] = await rows<{ id: string }>(db, sql`insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
    values (${s.alpha}, ${s.session}, 1, '2026-09-07', '2026-12-18', true) returning id`);
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);
const reaches = async (q: { text: string; params: string[] }) => (await client.unsafe(q.text, q.params)).length > 0;

// ---------------------------------------------------------------- form teachers

test("form teacher: reaches their form class and its students without teaching it a subject", async () => {
  const t2: Actor = s.teacher2;
  assert.deepEqual((await listClasses(db, t2, "assigned")).map((c) => c.name), []);

  await db.execute(sql`update classes set form_teacher_id = ${t2.membershipId} where id = ${s.jss2}`);
  assert.deepEqual((await listClasses(db, t2, "assigned")).map((c) => c.name), ["JSS 2 Blue"]);
  assert.deepEqual(data(await listStudents(db, t2, "assigned")).map((x) => x.firstName), ["Bayo"]);
  assert.ok(await reaches(classScopeQuery("assigned", s.jss2, t2)));
  assert.ok(await reaches(studentScopeQuery("assigned", s.bayo, t2)));
  assert.ok(!(await reaches(studentScopeQuery("assigned", s.ada, t2))));
  assert.deepEqual(data(await register(db, t2, "assigned", { date: "2026-10-05", classId: s.jss2 })).map((r) => r.name), ["Bayo Ade"]);

  // Scores stay with the subject teacher: being form teacher opens no score sheet.
  assert.equal(status(await scoreSheet(db, t2, "assigned", { classId: s.jss2, subjectId: s.maths, termId: term })), 404);

  const me = (await ownTeacherRecord(db, t2))!;
  assert.deepEqual(me.formClasses.map((c) => c.name), ["JSS 2 Blue"]);
  assert.deepEqual(me.assignments, []);

  // Stepping down removes the reach.
  await db.execute(sql`update classes set form_teacher_id = null where id = ${s.jss2}`);
  assert.ok(!(await reaches(studentScopeQuery("assigned", s.bayo, t2))));
  assert.equal(status(await register(db, t2, "assigned", { date: "2026-10-05", classId: s.jss2 })), 404);
});

// ---------------------------------------------------------------- whole-class register

test("register: a teacher saves the whole class in one go, and can change it", async () => {
  const saved = data(await markRegister(db, s.teacher, "assigned", { date: "2026-10-05", classId: s.jss1, marks: [{ studentId: s.ada, status: "present" }] }));
  assert.deepEqual(saved.map((r) => [r.name, r.status]), [["Ada Obi", "present"]]);
  const changed = data(await markRegister(db, s.teacher, "assigned", { date: "2026-10-05", classId: s.jss1, marks: [{ studentId: s.ada, status: "late" }] }));
  assert.equal(changed[0].status, "late");
  const [rec] = await rows<{ n: number; termId: string }>(db, sql`
    select count(*)::int as n, min(term_id::text) as "termId" from attendance where student_id = ${s.ada} and date = '2026-10-05'`);
  assert.deepEqual(rec, { n: 1, termId: term });
});

test("register: other classes, students from elsewhere, bad marks and future dates are refused, all or nothing", async () => {
  const mark = (actor: Actor, body: Record<string, unknown>) => markRegister(db, actor, "assigned", { date: "2026-10-06", classId: s.jss1, ...body });

  assert.equal(status(await mark(s.teacher, { classId: s.jss2, marks: [{ studentId: s.bayo, status: "present" }] })), 404);
  assert.equal(status(await mark(s.teacher, { marks: [{ studentId: s.ada, status: "present" }, { studentId: s.bayo, status: "present" }] })), 400);
  assert.equal(status(await mark(s.teacher, { marks: [{ studentId: s.ada, status: "asleep" }] })), 400);
  assert.equal(status(await mark(s.teacher, { marks: [] })), 400);
  assert.equal(status(await mark(s.teacher, { date: "2999-01-01", marks: [{ studentId: s.ada, status: "present" }] })), 400);
  assert.equal(status(await mark(s.betaTeacher, { marks: [{ studentId: s.ada, status: "present" }] })), 404);
  assert.equal(status(await markRegister(db, s.parent, "children", { date: "2026-10-06", classId: s.jss1, marks: [{ studentId: s.ada, status: "present" }] })), 404);

  const [{ n }] = await rows<{ n: number }>(db, sql`select count(*)::int as n from attendance where date = '2026-10-06'`);
  assert.equal(n, 0);
});

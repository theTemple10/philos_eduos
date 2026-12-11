/**
 * M2 step 7 (#15, docs/m2-plan.md §4): isolation, end to end on a real v2
 * database. School A is filled with one of everything, through the data
 * layer as its own staff would. Then, for each kind of outsider:
 * - every read returns nothing of what they shouldn't see;
 * - every write aimed at it is refused as "not found", so a refusal reveals
 *   nothing about what exists;
 * - a fingerprint of every school-owned table proves nothing changed.
 *
 * Outsiders: school B's admin (every permission, wrong school), a teacher
 * with no classes, a teacher of another class, a parent and a student
 * reaching for another child. Roles a permission isn't granted to at all
 * are refused before the data layer (src/lib/auth/permissions.test.ts).
 *
 * Run with `npm run test:db`.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Actor, type Db, type Result } from "./common.ts";
import type { Scope } from "../auth/permissions.ts";
import { deleteAnnouncement, listAnnouncements, postAnnouncement } from "./announcements.ts";
import { markAttendance, markRegister, register, studentAttendance } from "./attendance.ts";
import { deleteClass, getClass, listClasses, updateClass } from "./classes.ts";
import { approveComment, deleteComment, listComments, reopenComment, saveDraft, updateDraft } from "./comments.ts";
import { issueCredential, listCredentials, unlockCredential, type StudentAuth } from "./credentials.ts";
import { enrolStudents, promotionView, setStudentsStatus } from "./enrolment.ts";
import { linkGuardian, listParents, unlinkGuardian, updateGuardian } from "./guardians.ts";
import { addMaterial, deleteMaterial, listMaterials, openMaterial, type MaterialStorage } from "./materials.ts";
import { listContacts, listMessages, markRead, sendMessage } from "./messages.ts";
import {
  cancelInvoice,
  createFeeSchedule,
  createInvoice,
  deleteFeeSchedule,
  generateInvoices,
  listFeeSchedules,
  listInvoices,
  listPayments,
  paymentByReference,
  recordPayment,
  updateFeeSchedule,
} from "./payments.ts";
import { listReleases, releaseResults, withdrawRelease } from "./results.ts";
import { saveScores, scoreSheet, studentResults } from "./scores.ts";
import { deleteSession, deleteTerm, listSessions, updateSession, updateTerm } from "./sessions.ts";
import { listStaff, updateStaff } from "./staff.ts";
import { deleteStudent, getStudent, listStudents, updateStudent } from "./students.ts";
import { addAssignment, deleteSubject, listAssignments, listSubjects, removeAssignment, updateSubject } from "./subjects.ts";
import { createTask, deleteTask, listTasks, updateTask } from "./tasks.ts";
import { listTeachers, removeTeacher } from "./teachers.ts";
import { addTransport, listTransport, removeTransport, updateTransport } from "./transport.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;

/** What school A holds; filled in `before`. */
const a = {} as {
  term: string;
  assignment: string;
  comment: string;
  commentBayo: string;
  materialJss1: string;
  materialJss2: string;
  schedule: string;
  invoiceAda: string;
  invoiceBayo: string;
  paymentAda: string;
  paymentBayoRef: string;
  announcement: string;
  classAnnouncement: string;
  message: string;
  task: string;
  transportAda: string;
  transportBayo: string;
};

const storage: MaterialStorage = { exists: async () => true, remove: async () => {} };
const noAuth: StudentAuth = {
  createUser: async () => assert.fail("no Supabase user should be created for an outsider"),
  deleteUser: async () => {},
};

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const id = <T extends { id: string }>(r: Result<T>) => data(r).id;

/** Every refusal of something out of reach is a plain "not found". */
async function notFound(label: string, attempt: Promise<Result<unknown>>) {
  const r = await attempt;
  assert.ok(!r.ok, `${label}: should be refused, but succeeded`);
  assert.equal(r.status, 404, `${label}: expected 404, got ${r.status} (${r.error})`);
}

/**
 * A digest of every row school A owns, table by table (any table with a
 * school_id, the audit log included), plus the guardian links.
 */
async function fingerprint(): Promise<Record<string, string>> {
  const tables = await rows<{ table: string }>(
    db,
    sql`select table_name as "table" from information_schema.columns
         where table_schema = 'public' and column_name = 'school_id' order by table_name`,
  );
  const result: Record<string, string> = {};
  for (const { table } of tables) {
    const [r] = await rows<{ digest: string | null; n: number }>(
      db,
      sql`select md5(string_agg(t::text, '|' order by t::text)) as digest, count(*)::int as n
            from ${sql.identifier(table)} t where t.school_id = ${s.alpha}`,
    );
    result[table] = `${r.n}:${r.digest}`;
  }
  return result;
}

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
  [{ id: a.term }] = await rows<{ id: string }>(db, sql`insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
    values (${s.alpha}, ${s.session}, 1, '2026-09-07', '2026-12-18', true) returning id`);
  [{ id: a.assignment }] = await rows<{ id: string }>(db, sql`select id from teaching_assignments where teacher_id = ${s.teacher.membershipId}`);

  // Teaching: marks, registers, an approved comment, materials for each class, released results.
  data(await saveScores(db, s.teacher, "assigned", { classId: s.jss1, subjectId: s.maths, termId: a.term, entries: [{ studentId: s.ada, component: "ca1", score: 18 }] }));
  data(await saveScores(db, s.admin, "school", { classId: s.jss2, subjectId: s.maths, termId: a.term, entries: [{ studentId: s.bayo, component: "ca1", score: 12 }] }));
  data(await markRegister(db, s.teacher, "assigned", { date: "2026-10-05", classId: s.jss1, marks: [{ studentId: s.ada, status: "present" }] }));
  data(await markRegister(db, s.admin, "school", { date: "2026-10-05", classId: s.jss2, marks: [{ studentId: s.bayo, status: "absent" }] }));
  a.comment = id(await saveDraft(db, s.teacher, "assigned", { studentId: s.ada, subjectId: s.maths, termId: a.term, draft: "Ada works carefully." }));
  data(await approveComment(db, s.teacher, "assigned", { id: a.comment, finalText: "Ada works carefully and checks her answers." }));
  a.commentBayo = id(await saveDraft(db, s.admin, "school", { studentId: s.bayo, subjectId: s.maths, termId: a.term, draft: "Bayo is improving." }));
  data(await approveComment(db, s.admin, "school", { id: a.commentBayo, finalText: "Bayo is improving steadily in class." }));
  a.materialJss1 = id(await addMaterial(db, s.teacher, "assigned", { title: "Fractions", classId: s.jss1, subjectId: s.maths, fileUrl: "https://example.test/fractions" }, storage));
  a.materialJss2 = id(await addMaterial(db, s.admin, "school", { title: "Decimals", classId: s.jss2, fileUrl: "https://example.test/decimals" }, storage));
  data(await releaseResults(db, s.admin, { classId: s.jss1, termId: a.term }));
  data(await releaseResults(db, s.admin, { classId: s.jss2, termId: a.term }));

  // Money: a fee, an invoice per child, a payment against each.
  a.schedule = id(await createFeeSchedule(db, s.bursar, { title: "Tuition", amountKobo: 5_000_000, termId: a.term, dueOn: "2026-10-01" }));
  a.invoiceAda = id(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: a.schedule }));
  a.invoiceBayo = id(await createInvoice(db, s.bursar, { studentId: s.bayo, feeScheduleId: a.schedule }));
  a.paymentAda = id(await recordPayment(db, s.bursar, { invoiceId: a.invoiceAda, amountKobo: 1_000_000, method: "cash" }));
  a.paymentBayoRef = data(await recordPayment(db, s.bursar, { invoiceId: a.invoiceBayo, amountKobo: 500_000, method: "pos" })).reference;

  // Communication and operations.
  a.announcement = id(await postAnnouncement(db, s.admin, "school", { title: "Open day", body: "Saturday.", audience: "all" }));
  a.classAnnouncement = id(await postAnnouncement(db, s.teacher, "assigned", { title: "Quiz", body: "Friday.", classId: s.jss1 }));
  a.message = id(await sendMessage(db, s.parent, "parent", { recipientId: s.teacher.userId, body: "How is Ada doing?" }));
  a.task = id(await createTask(db, s.admin, { title: "Mark the mock exams", assignedTo: s.teacher.userId }));
  a.transportAda = id(await addTransport(db, s.registrar, { studentId: s.ada, busNumber: "BUS-1", route: "Yaba", driverName: "Mr Bello", driverPhone: "0801" }));
  a.transportBayo = id(await addTransport(db, s.registrar, { studentId: s.bayo, busNumber: "BUS-2", route: "Ikeja", driverName: "Mrs Ade", driverPhone: "0802" }));

  // School B gets a current session, so its admin's attempts reach the scope checks.
  await db.execute(sql`insert into academic_sessions (school_id, name, starts_on, ends_on, is_current)
                       values (${s.beta}, '2026/2027', '2026-09-07', '2027-07-23', true)`);

  // Logins: Ada has one (PIN), locked after wrong guesses.
  data(await issueCredential(db, s.registrar, { studentId: s.ada, kind: "pin" }, noAuth));
  await db.execute(sql`update student_credentials set failed_attempts = 5, locked_until = now() + interval '30 minutes' where student_id = ${s.ada}`);
});
after(() => close());

const alphaIds = () => new Set<string>([s.ada, s.bayo, s.jss1, s.jss2, s.maths, s.session, a.term, ...Object.values(a)]);
const leaks = (items: unknown) => {
  const known = alphaIds();
  const found = JSON.stringify(items).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
  return [...new Set(found.filter((x) => known.has(x)))];
};
const sees = (label: string, items: unknown) => assert.deepEqual(leaks(items), [], `${label} leaked school A ids`);

// ---------------------------------------------------------------- another school

test("isolation: school B's admin reads nothing of school A", async () => {
  const b = s.betaAdmin;
  const school: Scope = "school";
  sees("students", data(await listStudents(db, b, school)));
  assert.equal(await getStudent(db, b, school, s.ada), null);
  sees("classes", await listClasses(db, b, school));
  assert.equal(await getClass(db, b, school, s.jss1), null);
  sees("subjects", await listSubjects(db, b));
  sees("assignments", await listAssignments(db, b));
  sees("sessions", await listSessions(db, b));
  sees("staff", await listStaff(db, b, { includeLeft: true }));
  sees("teachers", await listTeachers(db, b));
  sees("parents", await listParents(db, b));
  sees("promotion", await promotionView(db, b));
  sees("logins", data(await listCredentials(db, b, school)));
  sees("comments", data(await listComments(db, b, school, {})));
  sees("materials", data(await listMaterials(db, b, school, {})));
  sees("fee schedules", await listFeeSchedules(db, b));
  sees("invoices", await listInvoices(db, b, school));
  sees("payments", await listPayments(db, b, school));
  assert.equal(await paymentByReference(db, b, school, a.paymentBayoRef), null);
  sees("announcements", await listAnnouncements(db, b, "school_admin"));
  sees("messages", await listMessages(db, b));
  sees("contacts", await listContacts(db, b, "school_admin"));
  sees("tasks", await listTasks(db, b, true));
  sees("transport", await listTransport(db, b, school));

  await notFound("results", studentResults(db, b, school, s.ada));
  await notFound("score sheet", scoreSheet(db, b, school, { classId: s.jss1, subjectId: s.maths, termId: a.term }));
  await notFound("register", register(db, b, school, { date: "2026-10-05", classId: s.jss1 }));
  await notFound("attendance", studentAttendance(db, b, school, s.ada));
  // Filtering by someone out of reach finds nothing (a list, not a 404).
  assert.deepEqual(data(await listComments(db, b, school, { studentId: s.ada })), []);
  await notFound("a class's materials", listMaterials(db, b, school, { classId: s.jss1 }));
  await notFound("open a material", openMaterial(db, b, school, a.materialJss1));
  await notFound("releases", listReleases(db, b, school, a.term));
});

test("isolation: school B's admin can change nothing in school A", async () => {
  const b = s.betaAdmin;
  const before = await fingerprint();

  await notFound("update student", updateStudent(db, b, { id: s.ada, firstName: "Hacked" }));
  await notFound("delete student", deleteStudent(db, b, s.bayo));
  await notFound("withdraw student", setStudentsStatus(db, b, { studentIds: [s.ada], status: "withdrawn" }));
  await notFound("enrol into B", enrolStudents(db, b, { studentIds: [s.ada], classId: s.betaClass }));
  await notFound("update class", updateClass(db, b, { id: s.jss1, capacity: 1 }));
  await notFound("delete class", deleteClass(db, b, s.jss2));
  await notFound("save scores", saveScores(db, b, "school", { classId: s.jss1, subjectId: s.maths, termId: a.term, entries: [{ studentId: s.ada, component: "ca1", score: 1 }] }));
  await notFound("mark register", markRegister(db, b, "school", { date: "2026-10-06", classId: s.jss1, marks: [{ studentId: s.ada, status: "absent" }] }));
  await notFound("mark attendance", markAttendance(db, b, "school", { studentId: s.ada, date: "2026-10-06", status: "absent" }));
  await notFound("draft comment", saveDraft(db, b, "school", { studentId: s.ada, subjectId: s.maths, termId: a.term, draft: "Rewritten." }));
  await notFound("edit draft", updateDraft(db, b, "school", { id: a.comment, draft: "Rewritten." }));
  await notFound("approve comment", approveComment(db, b, "school", { id: a.comment, finalText: "Rewritten by another school entirely." }));
  await notFound("reopen comment", reopenComment(db, b, "school", { id: a.comment }));
  await notFound("delete comment", deleteComment(db, b, "school", { id: a.comment }));
  await notFound("add material", addMaterial(db, b, "school", { title: "x", classId: s.jss1, fileUrl: "https://example.test/x" }, storage));
  await notFound("delete material", deleteMaterial(db, b, "school", a.materialJss1, storage));
  await notFound("release", releaseResults(db, b, { classId: s.jss1, termId: a.term }));
  await notFound("withdraw release", withdrawRelease(db, b, { classId: s.jss1, termId: a.term }));
  await notFound("update fee", updateFeeSchedule(db, b, { id: a.schedule, amountKobo: 1 }));
  await notFound("delete fee", deleteFeeSchedule(db, b, a.schedule));
  await notFound("invoice A's student", createInvoice(db, b, { studentId: s.ada, feeScheduleId: a.schedule }));
  await notFound("generate from A's fee", generateInvoices(db, b, { feeScheduleId: a.schedule }));
  await notFound("record payment", recordPayment(db, b, { invoiceId: a.invoiceAda, amountKobo: 100, method: "cash" }));
  await notFound("cancel invoice", cancelInvoice(db, b, { invoiceId: a.invoiceBayo }));
  await notFound("delete announcement", deleteAnnouncement(db, b, "school_admin", a.announcement));
  await notFound("announce to A's class", postAnnouncement(db, b, "school", { title: "x", body: "y", classId: s.jss1 }));
  await notFound("message A's teacher", sendMessage(db, b, "school_admin", { recipientId: s.teacher.userId, body: "hi" }));
  await notFound("read A's message", markRead(db, b, { id: a.message }));
  await notFound("update task", updateTask(db, b, true, { id: a.task, status: "completed" }));
  await notFound("delete task", deleteTask(db, b, a.task));
  await notFound("add transport", addTransport(db, b, { studentId: s.ada, busNumber: "X", route: "X", driverName: "X", driverPhone: "0" }));
  await notFound("update transport", updateTransport(db, b, { id: a.transportAda, route: "Elsewhere" }));
  await notFound("remove transport", removeTransport(db, b, a.transportBayo));
  await notFound("link A's parent", linkGuardian(db, b, { parentUserId: s.parent.userId, studentId: s.betaStudent }));
  await notFound("relabel A's link", updateGuardian(db, b, { parentUserId: s.parent.userId, studentId: s.ada, relationship: "Uncle" }));
  await notFound("unlink A's parent", unlinkGuardian(db, b, { parentUserId: s.parent.userId, studentId: s.ada }));
  await notFound("change A's staff", updateStaff(db, b, { id: s.teacher.membershipId, status: "suspended" }));
  await notFound("remove A's teacher", removeTeacher(db, b, s.teacher.membershipId));
  await notFound("rename A's subject", updateSubject(db, b, { id: s.maths, name: "Hacked" }));
  await notFound("delete A's subject", deleteSubject(db, b, s.maths));
  // Refused the same way as a teacher id that doesn't exist at all.
  const assign = (teacherId: string) => addAssignment(db, b, { teacherId, classId: s.betaClass, subjectId: s.maths });
  assert.deepEqual(await assign(s.teacher.membershipId), await assign(randomUUID()));
  assert.equal((await assign(s.teacher.membershipId)).ok, false);
  await notFound("remove A's assignment", removeAssignment(db, b, a.assignment));
  await notFound("update A's session", updateSession(db, b, { id: s.session, name: "Hacked" }));
  await notFound("delete A's session", deleteSession(db, b, s.session));
  await notFound("update A's term", updateTerm(db, b, { id: a.term, endsOn: "2026-12-19" }));
  await notFound("delete A's term", deleteTerm(db, b, a.term));
  await notFound("issue A's login", issueCredential(db, b, { studentId: s.ada, kind: "pin" }, noAuth));
  await notFound("unlock A's login", unlockCredential(db, b, "school", { studentId: s.ada }));

  assert.deepEqual(await fingerprint(), before);
});

// ---------------------------------------------------------------- teachers outside the class

test("isolation: a teacher with no classes reaches no student", async () => {
  const t = s.teacher2;
  const before = await fingerprint();
  assert.deepEqual(data(await listStudents(db, t, "assigned")), []);
  assert.deepEqual(await listClasses(db, t, "assigned"), []);
  assert.deepEqual(data(await listComments(db, t, "assigned", {})), []);
  assert.deepEqual(data(await listMaterials(db, t, "assigned", {})), []);
  assert.deepEqual(data(await listCredentials(db, t, "assigned")), []);

  await notFound("results", studentResults(db, t, "assigned", s.ada));
  await notFound("score sheet", scoreSheet(db, t, "assigned", { classId: s.jss1, subjectId: s.maths, termId: a.term }));
  await notFound("register", register(db, t, "assigned", { date: "2026-10-05", classId: s.jss1 }));
  await notFound("attendance", studentAttendance(db, t, "assigned", s.ada));
  await notFound("mark register", markRegister(db, t, "assigned", { date: "2026-10-06", classId: s.jss1, marks: [{ studentId: s.ada, status: "absent" }] }));
  await notFound("mark attendance", markAttendance(db, t, "assigned", { studentId: s.ada, date: "2026-10-06", status: "absent" }));
  await notFound("save scores", saveScores(db, t, "assigned", { classId: s.jss1, subjectId: s.maths, termId: a.term, entries: [{ studentId: s.ada, component: "ca1", score: 1 }] }));
  await notFound("reopen comment", reopenComment(db, t, "assigned", { id: a.comment }));
  await notFound("delete comment", deleteComment(db, t, "assigned", { id: a.comment }));
  await notFound("delete material", deleteMaterial(db, t, "assigned", a.materialJss1, storage));
  await notFound("open material", openMaterial(db, t, "assigned", a.materialJss1));
  await notFound("announce to a class", postAnnouncement(db, t, "assigned", { title: "x", body: "y", classId: s.jss1 }));
  await notFound("unlock a login", unlockCredential(db, t, "assigned", { studentId: s.ada }));
  assert.deepEqual(await fingerprint(), before);
});

test("isolation: a teacher can't reach a class they don't teach", async () => {
  const t = s.teacher; // JSS 1 Gold only; Bayo is in JSS 2 Blue.
  const before = await fingerprint();
  assert.deepEqual(data(await listStudents(db, t, "assigned")).map((x) => x.id), [s.ada]);
  assert.deepEqual((await listClasses(db, t, "assigned")).map((c) => c.id), [s.jss1]);
  assert.ok(!data(await listMaterials(db, t, "assigned", {})).some((m) => m.id === a.materialJss2));

  await notFound("results", studentResults(db, t, "assigned", s.bayo));
  await notFound("score sheet", scoreSheet(db, t, "assigned", { classId: s.jss2, subjectId: s.maths, termId: a.term }));
  await notFound("register", register(db, t, "assigned", { date: "2026-10-05", classId: s.jss2 }));
  await notFound("attendance", studentAttendance(db, t, "assigned", s.bayo));
  await notFound("mark attendance", markAttendance(db, t, "assigned", { studentId: s.bayo, date: "2026-10-06", status: "present" }));
  await notFound("comment", saveDraft(db, t, "assigned", { studentId: s.bayo, subjectId: s.maths, termId: a.term, draft: "x" }));
  await notFound("delete material", deleteMaterial(db, t, "assigned", a.materialJss2, storage));
  await notFound("announce", postAnnouncement(db, t, "assigned", { title: "x", body: "y", classId: s.jss2 }));
  await notFound("unlock", unlockCredential(db, t, "assigned", { studentId: s.bayo }));
  assert.deepEqual(await fingerprint(), before);
});

// ---------------------------------------------------------------- families

test("isolation: a parent sees their own child only", async () => {
  const p = s.parent; // Ada's parent; Bayo is someone else's child.
  const mine = (label: string, items: { studentId?: string; id?: string }[]) =>
    assert.ok(items.every((x) => (x.studentId ?? x.id) === s.ada), `${label}: another child's record`);
  mine("students", data(await listStudents(db, p, "children")));
  mine("invoices", await listInvoices(db, p, "children"));
  mine("payments", await listPayments(db, p, "children"));
  mine("transport", await listTransport(db, p, "children"));
  assert.ok(!data(await listMaterials(db, p, "children", {})).some((m) => m.id === a.materialJss2));
  assert.equal(await paymentByReference(db, p, "children", a.paymentBayoRef), null);
  assert.equal(await getStudent(db, p, "children", s.bayo), null);

  await notFound("results", studentResults(db, p, "children", s.bayo));
  await notFound("attendance", studentAttendance(db, p, "children", s.bayo));
  assert.deepEqual(data(await listComments(db, p, "children", { studentId: s.bayo })), []);
  assert.deepEqual(data(await listComments(db, p, "children", {})).map((c) => c.id), [a.comment]);
  await notFound("materials", listMaterials(db, p, "children", { studentId: s.bayo }));
  await notFound("open material", openMaterial(db, p, "children", a.materialJss2));
});

test("isolation: a student sees themself only", async () => {
  const me = s.studentActor; // Ada
  assert.deepEqual(data(await listStudents(db, me, "self")).map((x) => x.id), [s.ada]);
  assert.deepEqual((await listTransport(db, me, "self")).map((x) => x.id), [a.transportAda]);
  assert.equal(await getStudent(db, me, "self", s.bayo), null);
  assert.ok(!data(await listMaterials(db, me, "self", {})).some((m) => m.id === a.materialJss2));

  await notFound("results", studentResults(db, me, "self", s.bayo));
  await notFound("attendance", studentAttendance(db, me, "self", s.bayo));
  assert.deepEqual(data(await listComments(db, me, "self", { studentId: s.bayo })), []);
  assert.deepEqual(data(await listComments(db, me, "self", {})).map((c) => c.id), [a.comment]);
  await notFound("materials", listMaterials(db, me, "self", { studentId: s.bayo }));
  await notFound("open material", openMaterial(db, me, "self", a.materialJss2));
});

test("isolation: messages stay between sender and recipient", async () => {
  // The parent wrote to Teacher One; Teacher Two and the admin can't read or mark it.
  for (const other of [s.teacher2, s.admin, s.studentActor] as Actor[]) {
    assert.ok(!(await listMessages(db, other)).some((m) => m.id === a.message));
    await notFound("mark read", markRead(db, other, { id: a.message }));
  }
  data(await markRead(db, s.teacher, { id: a.message }));
});

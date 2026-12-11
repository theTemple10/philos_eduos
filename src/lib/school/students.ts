/**
 * Students (M2 step 2b, #15). A student belongs to a school; their class is
 * an enrolment in the school's CURRENT academic session, so class history
 * survives promotion.
 *
 * Reading follows the caller's `students:read` scope (school, assigned
 * classes, own children, or self). Managing needs `students:manage`, which
 * only exists at school scope. Parent links and student logins are not set
 * here: those come with invites (step 3) and credentials (step 6).
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { enrollments, students } from "../db/v2/schema.ts";
import type { Scope } from "../auth/permissions.ts";
import { classReach } from "./classes.ts";
import {
  CURRENT_ENROLMENT,
  asBody,
  currentSessionId,
  fail,
  notFound,
  ok,
  readDate,
  readOneOf,
  readText,
  readUuid,
  rows,
  run,
  type Actor,
  type Db,
  type Result,
} from "./common.ts";

export const STUDENT_STATUSES = ["active", "graduated", "withdrawn"] as const;

export type StudentView = {
  id: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  otherNames: string | null;
  dateOfBirth: string | null;
  status: string;
  /** This session's class, or null if not enrolled this session. */
  classId: string | null;
  className: string | null;
};

const MESSAGES = {
  students_school_admission_uq: "Another student in your school already has that admission number.",
  invoices_student_id_students_id_fk: "This student has fee records, so they can't be deleted. Set their status to withdrawn instead.",
  payments_student_id_students_id_fk: "This student has fee records, so they can't be deleted. Set their status to withdrawn instead.",
};

/** Restricts a student alias `s` to the students the caller reaches under `scope`. */
export function studentReach(actor: Actor, scope: Scope): SQL {
  switch (scope) {
    case "school":
      return sql`true`;
    case "assigned":
      // This session's students in the classes the teacher teaches or is form teacher of.
      return sql`s.id in (
        select e2.student_id from enrollments e2
          join academic_sessions a2 on a2.id = e2.session_id and a2.is_current
          join classes c2 on c2.id = e2.class_id
         where c2.form_teacher_id = ${actor.membershipId}
            or c2.id in (select ta.class_id from teaching_assignments ta where ta.teacher_id = ${actor.membershipId}))`;
    case "children":
      return sql`s.id in (select g.student_id from guardians g where g.parent_user_id = ${actor.userId})`;
    case "self":
      return sql`s.user_id = ${actor.userId}`;
  }
}

function listQuery(actor: Actor, scope: Scope, filter: SQL = sql``): SQL {
  return sql`
    select s.id, s.admission_no as "admissionNo", s.first_name as "firstName",
           s.last_name as "lastName", s.other_names as "otherNames",
           s.date_of_birth as "dateOfBirth", s.status,
           c.id as "classId", c.name as "className"
      from students s
      ${CURRENT_ENROLMENT}
      left join classes c on c.id = e.class_id
     where s.school_id = ${actor.schoolId}
       and ${studentReach(actor, scope)}
       ${filter}
     order by s.last_name, s.first_name, s.admission_no`;
}

/**
 * Students the caller may see, optionally only one class's current roster.
 * A class outside the caller's reach is "not found", not an empty list.
 */
export async function listStudents(
  db: Db,
  actor: Actor,
  scope: Scope,
  classId?: string | null,
): Promise<Result<StudentView[]>> {
  return run(async () => {
    if (classId === undefined || classId === null) return ok(await rows<StudentView>(db, listQuery(actor, scope)));
    const id = readUuid({ classId }, "classId", { required: true })!;
    const reachable = await rows(
      db,
      sql`select 1 from classes c where c.id = ${id} and c.school_id = ${actor.schoolId} and ${classReach(actor, scope)}`,
    );
    if (reachable.length === 0) return notFound("That class");
    return ok(await rows<StudentView>(db, listQuery(actor, scope, sql`and e.class_id = ${id}`)));
  });
}

export async function getStudent(db: Db, actor: Actor, scope: Scope, id: string): Promise<StudentView | null> {
  const found = await rows<StudentView>(db, listQuery(actor, scope, sql`and s.id = ${id}`));
  return found[0] ?? null;
}

/** The signed-in student's own record, if their login is linked to one. */
export async function ownStudentRecord(db: Db, actor: Actor): Promise<StudentView | null> {
  const found = await rows<StudentView>(db, listQuery(actor, "self"));
  return found[0] ?? null;
}

async function classInSchool(db: Db, actor: Actor, classId: string): Promise<boolean> {
  const found = await rows(db, sql`select 1 from classes where id = ${classId} and school_id = ${actor.schoolId}`);
  return found.length > 0;
}

/** Put the student in `classId` for the current session (insert or move). */
async function enrolThisSession(tx: Db, actor: Actor, studentId: string, classId: string, sessionId: string) {
  await tx
    .insert(enrollments)
    .values({ schoolId: actor.schoolId, studentId, classId, sessionId })
    .onConflictDoUpdate({ target: [enrollments.studentId, enrollments.sessionId], set: { classId } });
}

const NO_SESSION = "Set your school's current academic session before enrolling students.";

export function createStudent(db: Db, actor: Actor, input: unknown): Promise<Result<StudentView>> {
  return run(async () => {
    const body = asBody(input);
    const admissionNo = readText(body, "admissionNo", { required: true, max: 40 })!;
    const firstName = readText(body, "firstName", { required: true, max: 60 })!;
    const lastName = readText(body, "lastName", { required: true, max: 60 })!;
    const otherNames = readText(body, "otherNames", { nullable: true, max: 120 }) ?? null;
    const dateOfBirth = readDate(body, "dateOfBirth", { nullable: true }) ?? null;
    const classId = readUuid(body, "classId", { required: true })!;

    if (!(await classInSchool(db, actor, classId))) return notFound("That class");
    const sessionId = await currentSessionId(db, actor.schoolId);
    if (!sessionId) return fail(409, NO_SESSION);

    const id = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(students)
        .values({ schoolId: actor.schoolId, admissionNo, firstName, lastName, otherNames, dateOfBirth })
        .returning({ id: students.id });
      await enrolThisSession(tx, actor, created.id, classId, sessionId);
      return created.id;
    });
    return ok((await getStudent(db, actor, "school", id))!);
  }, MESSAGES);
}

export function updateStudent(db: Db, actor: Actor, input: unknown): Promise<Result<StudentView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const updates: Partial<typeof students.$inferInsert> = {};
    const admissionNo = readText(body, "admissionNo", { max: 40 });
    const firstName = readText(body, "firstName", { max: 60 });
    const lastName = readText(body, "lastName", { max: 60 });
    const otherNames = readText(body, "otherNames", { nullable: true, max: 120 });
    const dateOfBirth = readDate(body, "dateOfBirth", { nullable: true });
    const status = readOneOf(body, "status", STUDENT_STATUSES);
    const classId = readUuid(body, "classId");
    if (admissionNo !== undefined) updates.admissionNo = admissionNo!;
    if (firstName !== undefined) updates.firstName = firstName!;
    if (lastName !== undefined) updates.lastName = lastName!;
    if (otherNames !== undefined) updates.otherNames = otherNames;
    if (dateOfBirth !== undefined) updates.dateOfBirth = dateOfBirth;
    if (status !== undefined) updates.status = status;
    if (Object.keys(updates).length === 0 && classId === undefined) return fail(400, "Nothing to update.");

    if (!(await getStudent(db, actor, "school", id))) return notFound("That student");
    let sessionId: string | null = null;
    if (classId) {
      if (!(await classInSchool(db, actor, classId))) return notFound("That class");
      sessionId = await currentSessionId(db, actor.schoolId);
      if (!sessionId) return fail(409, NO_SESSION);
    }

    await db.transaction(async (tx) => {
      if (Object.keys(updates).length > 0) {
        await tx
          .update(students)
          .set(updates)
          .where(and(eq(students.id, id), eq(students.schoolId, actor.schoolId)));
      }
      if (classId && sessionId) await enrolThisSession(tx, actor, id, classId, sessionId);
    });
    return ok((await getStudent(db, actor, "school", id))!);
  }, MESSAGES);
}

/**
 * Delete a student entered by mistake. A student with academic or fee
 * history can't be deleted (that would erase it); withdraw them instead.
 */
export function deleteStudent(db: Db, actor: Actor, id: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    const studentId = readUuid({ id }, "id", { required: true })!;
    if (!(await getStudent(db, actor, "school", studentId))) return notFound("That student");
    const [history] = await rows<{ n: number }>(
      db,
      sql`select (select count(*) from scores where student_id = ${studentId})
               + (select count(*) from attendance where student_id = ${studentId})
               + (select count(*) from report_comments where student_id = ${studentId}) as n`,
    );
    if (Number(history.n) > 0) {
      return fail(409, "This student has scores, attendance or report comments, so they can't be deleted. Set their status to withdrawn instead.");
    }
    const deleted = await db
      .delete(students)
      .where(and(eq(students.id, studentId), eq(students.schoolId, actor.schoolId)))
      .returning({ id: students.id });
    return deleted[0] ? ok(deleted[0]) : notFound("That student");
  }, MESSAGES);
}

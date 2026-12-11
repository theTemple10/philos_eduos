/**
 * Subjects and teaching assignments (M2 step 4, #15).
 *
 * - Subjects: `subjects:manage`. Everyone in the school can read them.
 * - Teaching assignments (which teacher teaches which subject to which
 *   class): `assignments:manage`. They decide what a teacher reaches
 *   (the "assigned" scope) for marks, attendance, comments and materials.
 *
 * A subject with marks can't be deleted (they would lose their subject);
 * deleting one without marks also removes its teaching assignments.
 */
import { sql } from "drizzle-orm";
import { auditLog } from "../db/v2/schema.ts";
import { asBody, fail, notFound, ok, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export type SubjectView = {
  id: string;
  name: string;
  code: string | null;
  assignments: number;
  hasMarks: boolean;
};

export type AssignmentView = {
  id: string;
  teacherId: string;
  teacherName: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
};

const MESSAGES = {
  subjects_school_name_uq: "Your school already has a subject with that name.",
  assignments_uq: "That teacher already teaches that subject to that class.",
  scores_subject_id_subjects_id_fk: "This subject has marks, so it can't be deleted.",
};

async function audit(db: Db, actor: Actor, action: string, targetType: string, targetId: string, details: object) {
  await db.insert(auditLog).values({
    schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
    action, targetType, targetId, details,
  });
}

// ---------------------------------------------------------------- subjects

const SUBJECT_SELECT = sql`
  select s.id, s.name, s.code,
         (select count(*)::int from teaching_assignments ta where ta.subject_id = s.id) as assignments,
         exists (select 1 from scores sc where sc.subject_id = s.id) as "hasMarks"
    from subjects s`;

export async function listSubjects(db: Db, actor: Actor): Promise<SubjectView[]> {
  return rows<SubjectView>(db, sql`${SUBJECT_SELECT} where s.school_id = ${actor.schoolId} order by s.name`);
}

async function subjectView(db: Db, id: string): Promise<SubjectView> {
  const [row] = await rows<SubjectView>(db, sql`${SUBJECT_SELECT} where s.id = ${id}`);
  return row;
}

/** Body: { name, code? }. */
export async function createSubject(db: Db, actor: Actor, input: unknown): Promise<Result<SubjectView>> {
  return run(async () => {
    const body = asBody(input);
    const name = readText(body, "name", { required: true, max: 60 })!;
    const code = readText(body, "code", { nullable: true, max: 12 }) ?? null;
    const id = await db.transaction(async (tx) => {
      const [row] = await rows<{ id: string }>(tx, sql`
        insert into subjects (school_id, name, code) values (${actor.schoolId}, ${name}, ${code}) returning id`);
      await audit(tx, actor, "subjects.created", "subject", row.id, { name, code });
      return row.id;
    });
    return ok(await subjectView(db, id));
  }, MESSAGES);
}

/** Body: { id, name?, code? }. Renaming keeps every mark and assignment. */
export async function updateSubject(db: Db, actor: Actor, input: unknown): Promise<Result<SubjectView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const name = readText(body, "name", { max: 60 });
    const code = readText(body, "code", { nullable: true, max: 12 });
    if (!name && code === undefined) return fail(400, "Nothing to update.");
    const [before] = await rows<{ name: string; code: string | null }>(db, sql`
      select name, code from subjects where id = ${id} and school_id = ${actor.schoolId}`);
    if (!before) return notFound("That subject");
    await db.transaction(async (tx) => {
      await tx.execute(sql`update subjects set name = ${name ?? before.name}, code = ${code === undefined ? before.code : code} where id = ${id}`);
      await audit(tx, actor, "subjects.updated", "subject", id, { from: before, to: { name: name ?? before.name, code: code === undefined ? before.code : code } });
    });
    return ok(await subjectView(db, id));
  }, MESSAGES);
}

export async function deleteSubject(db: Db, actor: Actor, id: string | null): Promise<Result<{ id: string }>> {
  return run(async () => {
    const subjectId = readUuid({ id }, "id", { required: true })!;
    const deleted = await db.transaction(async (tx) => {
      const [row] = await rows<{ name: string }>(tx, sql`
        delete from subjects where id = ${subjectId} and school_id = ${actor.schoolId} returning name`);
      if (!row) return false;
      await audit(tx, actor, "subjects.deleted", "subject", subjectId, { name: row.name });
      return true;
    });
    return deleted ? ok({ id: subjectId }) : notFound("That subject");
  }, MESSAGES);
}

// ---------------------------------------------------------------- teaching assignments

const ASSIGNMENT_SELECT = sql`
  select ta.id, ta.teacher_id as "teacherId", coalesce(u.name, u.email) as "teacherName",
         c.id as "classId", c.name as "className", s.id as "subjectId", s.name as "subjectName"
    from teaching_assignments ta
    join memberships m on m.id = ta.teacher_id
    join users u on u.id = m.user_id
    join classes c on c.id = ta.class_id
    join subjects s on s.id = ta.subject_id`;

/** Optionally only one class's or one teacher's. */
export async function listAssignments(
  db: Db,
  actor: Actor,
  { classId, teacherId }: { classId?: string | null; teacherId?: string | null } = {},
): Promise<AssignmentView[]> {
  return rows<AssignmentView>(db, sql`${ASSIGNMENT_SELECT}
    where ta.school_id = ${actor.schoolId}
      ${classId ? sql`and ta.class_id = ${classId}` : sql``}
      ${teacherId ? sql`and ta.teacher_id = ${teacherId}` : sql``}
    order by c.name, s.name, coalesce(u.name, u.email)`);
}

/** Body: { teacherId (membership id), classId, subjectId }. */
export async function addAssignment(db: Db, actor: Actor, input: unknown): Promise<Result<AssignmentView>> {
  return run(async () => {
    const body = asBody(input);
    const teacherId = readUuid(body, "teacherId", { required: true })!;
    const classId = readUuid(body, "classId", { required: true })!;
    const subjectId = readUuid(body, "subjectId", { required: true })!;
    const [check] = await rows<{ teacher: boolean; cls: boolean; subject: boolean }>(db, sql`select
      exists (select 1 from memberships where id = ${teacherId} and school_id = ${actor.schoolId} and role = 'teacher' and status = 'active') as teacher,
      exists (select 1 from classes where id = ${classId} and school_id = ${actor.schoolId}) as cls,
      exists (select 1 from subjects where id = ${subjectId} and school_id = ${actor.schoolId}) as subject`);
    if (!check.teacher) return fail(400, "Assignments are for active teachers in your school.");
    if (!check.cls) return notFound("That class");
    if (!check.subject) return notFound("That subject");
    const id = await db.transaction(async (tx) => {
      const [row] = await rows<{ id: string }>(tx, sql`
        insert into teaching_assignments (school_id, teacher_id, class_id, subject_id)
        values (${actor.schoolId}, ${teacherId}, ${classId}, ${subjectId}) returning id`);
      await audit(tx, actor, "assignments.added", "teaching_assignment", row.id, { teacherId, classId, subjectId });
      return row.id;
    });
    const [view] = await rows<AssignmentView>(db, sql`${ASSIGNMENT_SELECT} where ta.id = ${id}`);
    return ok(view);
  }, MESSAGES);
}

/** The teacher keeps any marks they entered; they just stop reaching that class and subject. */
export async function removeAssignment(db: Db, actor: Actor, id: string | null): Promise<Result<{ id: string }>> {
  return run(async () => {
    const assignmentId = readUuid({ id }, "id", { required: true })!;
    const removed = await db.transaction(async (tx) => {
      const [row] = await rows<{ teacherId: string; classId: string; subjectId: string }>(tx, sql`
        delete from teaching_assignments where id = ${assignmentId} and school_id = ${actor.schoolId}
        returning teacher_id as "teacherId", class_id as "classId", subject_id as "subjectId"`);
      if (!row) return false;
      await audit(tx, actor, "assignments.removed", "teaching_assignment", assignmentId, row);
      return true;
    });
    return removed ? ok({ id: assignmentId }) : notFound("That assignment");
  });
}

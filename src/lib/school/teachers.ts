/**
 * Teachers (M2 step 2b, #15). In v2 a teacher is an active `teacher`
 * membership; what they teach is their teaching assignments, and a class
 * can name them as form teacher.
 *
 * Here: listing teachers, a teacher's own view, and removing a teacher.
 * Appointing one is an invite (step 3); assigning classes and subjects is a
 * school-admin tool (step 4).
 */
import { and, eq, sql } from "drizzle-orm";
import { auditLog, classes, memberships, teachingAssignments } from "../db/v2/schema.ts";
import { fail, isUuid, notFound, ok, rows, run, type Actor, type Db, type Result } from "./common.ts";

export type TeacherView = {
  /** The membership id: what assignments and form classes point at. */
  id: string;
  userId: string;
  name: string | null;
  email: string;
  assignments: { classId: string; className: string; subjectId: string; subjectName: string }[];
  formClasses: { id: string; name: string }[];
};

function teachersQuery(actor: Actor, onlyMembership?: string) {
  return sql`
    select m.id, u.id as "userId", u.name, u.email,
           coalesce((select json_agg(json_build_object(
                       'classId', c.id, 'className', c.name,
                       'subjectId', sub.id, 'subjectName', sub.name) order by c.name, sub.name)
                       from teaching_assignments ta
                       join classes c on c.id = ta.class_id
                       join subjects sub on sub.id = ta.subject_id
                      where ta.teacher_id = m.id), '[]'::json) as assignments,
           coalesce((select json_agg(json_build_object('id', fc.id, 'name', fc.name) order by fc.name)
                       from classes fc where fc.form_teacher_id = m.id), '[]'::json) as "formClasses"
      from memberships m
      join users u on u.id = m.user_id
     where m.school_id = ${actor.schoolId} and m.role = 'teacher' and m.status = 'active'
       ${onlyMembership ? sql`and m.id = ${onlyMembership}` : sql``}
     order by coalesce(u.name, u.email)`;
}

export async function listTeachers(db: Db, actor: Actor): Promise<TeacherView[]> {
  return rows<TeacherView>(db, teachersQuery(actor));
}

/** The signed-in teacher's own record (their membership is the actor's). */
export async function ownTeacherRecord(db: Db, actor: Actor): Promise<TeacherView | null> {
  const found = await rows<TeacherView>(db, teachersQuery(actor, actor.membershipId));
  return found[0] ?? null;
}

/**
 * Remove a teacher from the school: their membership ends ("left", kept for
 * history), their teaching assignments go, and classes they led lose their
 * form teacher. Recorded in the audit log.
 */
export function removeTeacher(db: Db, actor: Actor, id: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    if (!isUuid(id)) return fail(400, "id must be a valid id.");
    if (id === actor.membershipId) return fail(400, "You can't remove yourself.");

    const removed = await db.transaction(async (tx) => {
      const [ended] = await tx
        .update(memberships)
        .set({ status: "left" })
        .where(
          and(
            eq(memberships.id, id),
            eq(memberships.schoolId, actor.schoolId),
            eq(memberships.role, "teacher"),
            eq(memberships.status, "active"),
          ),
        )
        .returning({ id: memberships.id, userId: memberships.userId });
      if (!ended) return null;
      const assignments = await tx
        .delete(teachingAssignments)
        .where(eq(teachingAssignments.teacherId, id))
        .returning({ id: teachingAssignments.id });
      const formClasses = await tx
        .update(classes)
        .set({ formTeacherId: null })
        .where(eq(classes.formTeacherId, id))
        .returning({ id: classes.id });
      await tx.insert(auditLog).values({
        schoolId: actor.schoolId,
        actorId: actor.userId,
        actorEmail: actor.email ?? null,
        action: "teacher.removed",
        targetType: "membership",
        targetId: id,
        details: { userId: ended.userId, assignmentsRemoved: assignments.length, formClassesCleared: formClasses.length },
      });
      return ended;
    });
    return removed ? ok({ id: removed.id }) : notFound("That teacher");
  });
}

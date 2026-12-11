/**
 * Classes (M2 step 2b, #15). A class is a level and an arm ("JSS 2" + "Gold"),
 * with an optional form teacher and capacity.
 *
 * Reading follows the caller's `students:read` scope: the classes holding
 * students they may see. Managing needs `classes:manage`, which only exists
 * at school scope.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { classes, memberships } from "../db/v2/schema.ts";
import type { Scope } from "../auth/permissions.ts";
import {
  asBody,
  fail,
  notFound,
  ok,
  readPositiveInt,
  readText,
  readUuid,
  rows,
  run,
  type Actor,
  type Db,
  type Result,
} from "./common.ts";

export type ClassView = {
  id: string;
  level: string;
  arm: string;
  name: string;
  capacity: number | null;
  formTeacherId: string | null;
  formTeacherName: string | null;
  studentCount: number;
};

const MESSAGES = {
  classes_school_name_uq: "Your school already has a class with that name.",
};

/** Restricts a class alias `c` to the classes the caller reaches under `scope`. */
export function classReach(actor: Actor, scope: Scope): SQL {
  switch (scope) {
    case "school":
      return sql`true`;
    case "assigned":
      // Classes they teach a subject in, and their form class (see scope-sql.ts).
      return sql`(c.form_teacher_id = ${actor.membershipId}
        or c.id in (select ta.class_id from teaching_assignments ta where ta.teacher_id = ${actor.membershipId}))`;
    case "children":
      return sql`c.id in (
        select e.class_id from enrollments e
          join academic_sessions a on a.id = e.session_id and a.is_current
          join guardians g on g.student_id = e.student_id
         where g.parent_user_id = ${actor.userId})`;
    case "self":
      return sql`c.id in (
        select e.class_id from enrollments e
          join academic_sessions a on a.id = e.session_id and a.is_current
          join students st on st.id = e.student_id
         where st.user_id = ${actor.userId})`;
  }
}

function listQuery(actor: Actor, scope: Scope, only?: string): SQL {
  return sql`
    select c.id, c.level, c.arm, c.name, c.capacity,
           c.form_teacher_id as "formTeacherId",
           coalesce(u.name, u.email) as "formTeacherName",
           (select count(*)::int from enrollments e
              join academic_sessions a on a.id = e.session_id and a.is_current
             where e.class_id = c.id) as "studentCount"
      from classes c
      left join memberships m on m.id = c.form_teacher_id
      left join users u on u.id = m.user_id
     where c.school_id = ${actor.schoolId}
       and ${classReach(actor, scope)}
       ${only ? sql`and c.id = ${only}` : sql``}
     order by c.name`;
}

export async function listClasses(db: Db, actor: Actor, scope: Scope): Promise<ClassView[]> {
  return rows<ClassView>(db, listQuery(actor, scope));
}

export async function getClass(db: Db, actor: Actor, scope: Scope, id: string): Promise<ClassView | null> {
  const found = await rows<ClassView>(db, listQuery(actor, scope, id));
  return found[0] ?? null;
}

/** "JSS 2" + "Gold" → "JSS 2 Gold"; no arm → just the level. */
export function className(level: string, arm: string): string {
  return arm ? `${level} ${arm}` : level;
}

/** A form teacher must be an active teacher in the same school. */
async function checkFormTeacher(db: Db, actor: Actor, membershipId: string): Promise<boolean> {
  const found = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.id, membershipId),
        eq(memberships.schoolId, actor.schoolId),
        eq(memberships.role, "teacher"),
        eq(memberships.status, "active"),
      ),
    );
  return found.length > 0;
}

export function createClass(db: Db, actor: Actor, input: unknown): Promise<Result<ClassView>> {
  return run(async () => {
    const body = asBody(input);
    const level = readText(body, "level", { required: true, max: 40 })!;
    const arm = readText(body, "arm", { nullable: true, max: 40 }) ?? "";
    const capacity = readPositiveInt(body, "capacity", { nullable: true, max: 500 }) ?? null;
    const formTeacherId = readUuid(body, "formTeacherId", { nullable: true }) ?? null;

    if (formTeacherId && !(await checkFormTeacher(db, actor, formTeacherId))) {
      return fail(400, "The form teacher must be an active teacher in your school.");
    }
    const [created] = await db
      .insert(classes)
      .values({ schoolId: actor.schoolId, level, arm, name: className(level, arm), capacity, formTeacherId })
      .returning({ id: classes.id });
    return ok((await getClass(db, actor, "school", created.id))!);
  }, MESSAGES);
}

export function updateClass(db: Db, actor: Actor, input: unknown): Promise<Result<ClassView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const level = readText(body, "level", { max: 40 });
    const arm = readText(body, "arm", { nullable: true, max: 40 });
    const capacity = readPositiveInt(body, "capacity", { nullable: true, max: 500 });
    const formTeacherId = readUuid(body, "formTeacherId", { nullable: true });

    const current = await getClass(db, actor, "school", id);
    if (!current) return notFound("That class");
    if (formTeacherId && !(await checkFormTeacher(db, actor, formTeacherId))) {
      return fail(400, "The form teacher must be an active teacher in your school.");
    }

    const updates: Partial<typeof classes.$inferInsert> = {};
    if (level !== undefined || arm !== undefined) {
      updates.level = level ?? current.level;
      updates.arm = arm === undefined ? current.arm : (arm ?? "");
      updates.name = className(updates.level, updates.arm);
    }
    if (capacity !== undefined) updates.capacity = capacity;
    if (formTeacherId !== undefined) updates.formTeacherId = formTeacherId;
    if (Object.keys(updates).length === 0) return fail(400, "Nothing to update.");

    await db
      .update(classes)
      .set(updates)
      .where(and(eq(classes.id, id), eq(classes.schoolId, actor.schoolId)));
    return ok((await getClass(db, actor, "school", id))!);
  }, MESSAGES);
}

export function deleteClass(db: Db, actor: Actor, id: unknown): Promise<Result<{ id: string }>> {
  return run(
    async () => {
      const classId = readUuid({ id }, "id", { required: true })!;
      // Another school's class is simply not found: check that before saying
      // anything about what the class holds (M2 step 7 isolation test).
      const [usage] = await rows<{ found: boolean; fees: number; materials: number }>(
        db,
        sql`select exists (select 1 from classes where id = ${classId} and school_id = ${actor.schoolId}) as found,
                   (select count(*)::int from fee_schedules where class_id = ${classId}) as fees,
                   (select count(*)::int from study_materials where class_id = ${classId}) as materials`,
      );
      if (!usage.found) return notFound("That class");
      // Fee schedules and materials would go with the class (cascade): refuse instead.
      if (usage.fees > 0 || usage.materials > 0) {
        return fail(409, "This class has fee schedules or learning materials. Remove those first.");
      }
      const deleted = await db
        .delete(classes)
        .where(and(eq(classes.id, classId), eq(classes.schoolId, actor.schoolId)))
        .returning({ id: classes.id });
      return deleted[0] ? ok(deleted[0]) : notFound("That class");
    },
    {
      enrollments_class_id_classes_id_fk:
        "This class has (or had) students enrolled. Move them to another class first; past enrolments keep it.",
    },
  );
}

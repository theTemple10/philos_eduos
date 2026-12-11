/**
 * Attendance (M2 step 2b, #15): one record per student per day, linked to the
 * term the day falls in. Not held back by result releases: parents should
 * know about an absence the same day.
 *
 * Reading (`attendance:read`) follows the student scope. A day's register is
 * for school and assigned scope only (it lists other children). Marking
 * (`attendance:write`): school scope, or a teacher for students in classes
 * they teach.
 */
import { sql } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import { classReach } from "./classes.ts";
import { Invalid, asBody, fail, notFound, ok, readDate, readOneOf, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { studentReach } from "./students.ts";
import { termForDate } from "./terms.ts";

export const ATTENDANCE_STATUSES = ["present", "absent", "late", "excused"] as const;

export type AttendanceRecord = { id: string; studentId: string; date: string; status: string; termId: string | null; markedAt: string };

async function reachesStudent(db: Db, actor: Actor, scope: Scope, studentId: string): Promise<boolean> {
  const found = await rows(
    db, sql`select 1 from students s where s.id = ${studentId} and s.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}`);
  return found.length > 0;
}

/** One student's attendance, newest first. */
export function studentAttendance(db: Db, actor: Actor, scope: Scope, studentId: unknown): Promise<Result<AttendanceRecord[]>> {
  return run(async () => {
    const id = readUuid({ studentId }, "studentId", { required: true })!;
    if (!(await reachesStudent(db, actor, scope, id))) return notFound("That student");
    return ok(
      await rows<AttendanceRecord>(
        db,
        sql`select id, student_id as "studentId", date, status, term_id as "termId", marked_at as "markedAt"
              from attendance where student_id = ${id} and school_id = ${actor.schoolId}
             order by date desc`,
      ),
    );
  });
}

export type RegisterRow = { studentId: string; admissionNo: string; name: string; classId: string; className: string; status: string | null };

/** A day's register: every reachable student (optionally one class) with that day's mark, if any. */
export function register(db: Db, actor: Actor, scope: Scope, query: { date: unknown; classId?: unknown }): Promise<Result<RegisterRow[]>> {
  return run(async () => {
    if (scope !== "school" && scope !== "assigned") return notFound("That register");
    const date = readDate({ date: query.date }, "date") ?? null;
    if (!date) return fail(400, "date is required.");
    const classId = query.classId === undefined || query.classId === null ? null : readUuid({ classId: query.classId }, "classId", { required: true })!;
    if (classId) {
      const reachable = await rows(db, sql`select 1 from classes c where c.id = ${classId} and c.school_id = ${actor.schoolId} and ${classReach(actor, scope)}`);
      if (reachable.length === 0) return notFound("That class");
    }
    return ok(
      await rows<RegisterRow>(
        db,
        sql`select s.id as "studentId", s.admission_no as "admissionNo", s.first_name || ' ' || s.last_name as name,
                   c.id as "classId", c.name as "className", att.status
              from students s
              join enrollments e on e.student_id = s.id
              join academic_sessions cur on cur.id = e.session_id and cur.is_current
              join classes c on c.id = e.class_id
              left join attendance att on att.student_id = s.id and att.date = ${date}
             where s.school_id = ${actor.schoolId} and s.status = 'active'
               and ${classReach(actor, scope)}
               ${classId ? sql`and c.id = ${classId}` : sql``}
             order by c.name, s.last_name, s.first_name`,
      ),
    );
  });
}

/** Today in Nigeria (UTC+1): the latest day that can be marked. */
const nigeriaToday = () => new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * Save a class's register for one day in one go. Body: { date, classId,
 * marks: [{ studentId, status }] }. Every student must be on the class's
 * roster this session; all or nothing. Returns the class's register.
 */
export function markRegister(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<RegisterRow[]>> {
  return run(async () => {
    if (scope !== "school" && scope !== "assigned") return notFound("That class");
    const body = asBody(input);
    const date = readDate(body, "date");
    if (!date) return fail(400, "date is required.");
    if (date > nigeriaToday()) return fail(400, "Attendance can't be marked for a future date.");
    const classId = readUuid(body, "classId", { required: true })!;
    if (!Array.isArray(body.marks) || body.marks.length === 0) return fail(400, "marks must be a non-empty list.");
    if (body.marks.length > 500) return fail(400, "Send at most 500 marks at a time.");

    const roster = await register(db, actor, scope, { date, classId });
    if (!roster.ok) return roster;
    const onRoll = new Set(roster.data.map((r) => r.studentId));
    const marks = body.marks.map((raw, i) => {
      const entry = asBody(raw);
      const studentId = readUuid(entry, "studentId", { required: true })!;
      if (!onRoll.has(studentId)) throw new Invalid(`marks[${i}]: that student isn't in this class this session.`);
      const status = readOneOf(entry, "status", ATTENDANCE_STATUSES);
      if (!status) throw new Invalid(`marks[${i}]: status must be one of: ${ATTENDANCE_STATUSES.join(", ")}.`);
      return { studentId, status };
    });

    const termId = await termForDate(db, actor.schoolId, date);
    await db.transaction(async (tx) => {
      for (const m of marks) {
        await tx.execute(sql`
          insert into attendance (school_id, student_id, term_id, date, status, marked_by)
          values (${actor.schoolId}, ${m.studentId}, ${termId}, ${date}, ${m.status}, ${actor.userId})
          on conflict (student_id, date)
          do update set status = excluded.status, term_id = excluded.term_id, marked_by = excluded.marked_by, marked_at = now()`);
      }
    });
    return register(db, actor, scope, { date, classId });
  });
}

/** Mark (or re-mark) one student for one day. Body: { studentId, date, status } */
export function markAttendance(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<AttendanceRecord>> {
  return run(async () => {
    const body = asBody(input);
    const studentId = readUuid(body, "studentId", { required: true })!;
    const date = readDate(body, "date");
    if (!date) return fail(400, "date is required.");
    const status = readOneOf(body, "status", ATTENDANCE_STATUSES);
    if (!status) return fail(400, `status must be one of: ${ATTENDANCE_STATUSES.join(", ")}.`);
    if (date > nigeriaToday()) return fail(400, "Attendance can't be marked for a future date.");
    if (!(await reachesStudent(db, actor, scope, studentId))) return notFound("That student");

    const termId = await termForDate(db, actor.schoolId, date);
    const [record] = await rows<AttendanceRecord>(
      db,
      sql`insert into attendance (school_id, student_id, term_id, date, status, marked_by)
          values (${actor.schoolId}, ${studentId}, ${termId}, ${date}, ${status}, ${actor.userId})
          on conflict (student_id, date)
          do update set status = excluded.status, term_id = excluded.term_id, marked_by = excluded.marked_by, marked_at = now()
          returning id, student_id as "studentId", date, status, term_id as "termId", marked_at as "markedAt"`,
    );
    return ok(record);
  });
}

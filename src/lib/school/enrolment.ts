/**
 * Promotion at the start of a session (M2 step 5, #27): `students:manage`,
 * the school admin and the registrar.
 *
 * A student's class is an enrolment in one academic session. When the
 * school admin makes a new session current, every student starts it with
 * no class. Here the registrar sees who is waiting, grouped by last
 * session's class, and in bulk either enrols them into a class for the
 * current session (promotion, or repeating a year) or marks them as
 * graduated or withdrawn. Class levels are the school's own names, so the
 * registrar always picks the target class; nothing is guessed.
 */
import { sql } from "drizzle-orm";
import { enrollments } from "../db/v2/schema.ts";
import { STUDENT_STATUSES } from "./students.ts";
import {
  Invalid,
  asBody,
  currentSessionId,
  fail,
  isUuid,
  notFound,
  ok,
  readOneOf,
  readUuid,
  rows,
  run,
  type Actor,
  type Db,
  type Result,
} from "./common.ts";

type SessionRef = { id: string; name: string };

export type WaitingStudent = {
  studentId: string;
  admissionNo: string;
  name: string;
  /** Their class in the previous session, if they had one. */
  lastClassId: string | null;
  lastClassName: string | null;
};

export type PromotionView = {
  currentSession: SessionRef | null;
  /** The session before the current one, by start date. */
  previousSession: SessionRef | null;
  /** Active students with no class in the current session. */
  waiting: WaitingStudent[];
};

const NO_SESSION = "Set your school's current academic session first.";
const MAX_BATCH = 500;

export async function promotionView(db: Db, actor: Actor): Promise<PromotionView> {
  const [current] = await rows<SessionRef & { startsOn: string }>(db, sql`
    select id, name, starts_on as "startsOn" from academic_sessions
     where school_id = ${actor.schoolId} and is_current`);
  if (!current) return { currentSession: null, previousSession: null, waiting: [] };

  const [previous] = await rows<SessionRef>(db, sql`
    select id, name from academic_sessions
     where school_id = ${actor.schoolId} and starts_on < ${current.startsOn}
     order by starts_on desc limit 1`);

  const waiting = await rows<WaitingStudent>(db, sql`
    select s.id as "studentId", s.admission_no as "admissionNo",
           s.first_name || ' ' || s.last_name as name,
           pc.id as "lastClassId", pc.name as "lastClassName"
      from students s
      left join enrollments pe on pe.student_id = s.id and pe.session_id = ${previous?.id ?? null}
      left join classes pc on pc.id = pe.class_id
     where s.school_id = ${actor.schoolId} and s.status = 'active'
       and not exists (select 1 from enrollments e where e.student_id = s.id and e.session_id = ${current.id})
     order by pc.name nulls last, s.last_name, s.first_name, s.admission_no`);

  return {
    currentSession: { id: current.id, name: current.name },
    previousSession: previous ?? null,
    waiting,
  };
}

function readStudentIds(body: Record<string, unknown>): string[] {
  const raw = body.studentIds;
  if (!Array.isArray(raw) || raw.length === 0) throw new Invalid("Choose at least one student (studentIds).");
  if (raw.length > MAX_BATCH) throw new Invalid(`At most ${MAX_BATCH} students at a time.`);
  if (!raw.every(isUuid)) throw new Invalid("studentIds must be valid ids.");
  return [...new Set(raw as string[])];
}

/** How many of `ids` are this school's students, and how many of those are active. */
async function countStudents(db: Db, actor: Actor, ids: string[]) {
  const [c] = await rows<{ found: number; active: number }>(db, sql`
    select count(*)::int as found, count(*) filter (where status = 'active')::int as active
      from students where school_id = ${actor.schoolId} and id in ${ids}`);
  return c;
}

/**
 * Body: { studentIds, classId }. Puts each student in `classId` for the
 * current session, moving any already enrolled this session. Only active
 * students; all or nothing.
 */
export function enrolStudents(db: Db, actor: Actor, input: unknown): Promise<Result<{ enrolled: number }>> {
  return run(async () => {
    const body = asBody(input);
    const studentIds = readStudentIds(body);
    const classId = readUuid(body, "classId", { required: true })!;

    const sessionId = await currentSessionId(db, actor.schoolId);
    if (!sessionId) return fail(409, NO_SESSION);
    const cls = await rows(db, sql`select 1 from classes where id = ${classId} and school_id = ${actor.schoolId}`);
    if (cls.length === 0) return notFound("That class");
    const { found, active } = await countStudents(db, actor, studentIds);
    if (found !== studentIds.length) return notFound("One of those students");
    if (active !== found) {
      return fail(409, "Graduated or withdrawn students can't be enrolled. Set them back to active first.");
    }

    await db
      .insert(enrollments)
      .values(studentIds.map((studentId) => ({ schoolId: actor.schoolId, studentId, classId, sessionId })))
      .onConflictDoUpdate({ target: [enrollments.studentId, enrollments.sessionId], set: { classId } });
    return ok({ enrolled: studentIds.length });
  });
}

/**
 * Body: { studentIds, status }. Marks students as graduated or withdrawn
 * (or active again). Their class history is kept.
 */
export function setStudentsStatus(db: Db, actor: Actor, input: unknown): Promise<Result<{ updated: number }>> {
  return run(async () => {
    const body = asBody(input);
    const studentIds = readStudentIds(body);
    const status = readOneOf(body, "status", STUDENT_STATUSES);
    if (!status) throw new Invalid(`status must be one of: ${STUDENT_STATUSES.join(", ")}.`);

    const { found } = await countStudents(db, actor, studentIds);
    if (found !== studentIds.length) return notFound("One of those students");
    await db.execute(sql`update students set status = ${status}
                          where school_id = ${actor.schoolId} and id in ${studentIds}`);
    return ok({ updated: studentIds.length });
  });
}

/**
 * Scores (M2 step 2b, #15, #27): one mark per student, subject, term and
 * component, under the school's assessment scheme.
 *
 * Who sees what (`scores:read`):
 * - school scope: everything in the school;
 * - assigned (teacher): only the subjects they teach, in the classes they teach them;
 * - children / self: only terms whose results are released for the student's class.
 * Writing (`scores:write`) is per class sheet: school scope, or a teacher who
 * teaches that subject to that class. A released class-term is frozen.
 *
 * Marks changed after a class-term was released once (and then withdrawn)
 * are audited with their old and new values: "scores.changed_after_release".
 */
import { sql, type SQL } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import { checkMark, subjectResult, termLabel, type SubjectResult } from "./assessment.ts";
import { asBody, fail, Invalid, notFound, ok, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { auditLog } from "../db/v2/schema.ts";
import { FROZEN, isReleased, releasedSql } from "./results.ts";
import { studentReach } from "./students.ts";
import { schemeForSession, termInSchool } from "./terms.ts";

/** SQL: does the caller (a teacher) teach this subject to this class? Column expressions. */
export function teachesSql(actor: Actor, classExpr: string, subjectExpr: string): SQL {
  return sql`exists (select 1 from teaching_assignments ta
                      where ta.teacher_id = ${actor.membershipId}
                        and ta.class_id = ${sql.raw(classExpr)} and ta.subject_id = ${sql.raw(subjectExpr)})`;
}

/** Which marks of a reachable student the caller may see. Aliases: sc (scores), e (enrolment that session), t (term). */
function markVisibility(actor: Actor, scope: Scope): SQL {
  switch (scope) {
    case "school":
      return sql`true`;
    case "assigned":
      return teachesSql(actor, "e.class_id", "sc.subject_id");
    case "children":
    case "self":
      return releasedSql("e.class_id", "t.id");
  }
}

export type TermResults = {
  termId: string;
  termLabel: string;
  className: string | null;
  released: boolean;
  /** The assessment parts that term was marked in (the session's scheme), for column headings. */
  components: { key: string; label: string; max: number }[];
  subjects: SubjectResult[];
};
export type StudentResults = { studentId: string; name: string; terms: TermResults[] };

/** A student's results by term, limited to what the caller may see. */
export function studentResults(
  db: Db,
  actor: Actor,
  scope: Scope,
  studentId: unknown,
  termId?: unknown,
): Promise<Result<StudentResults>> {
  return run(async () => {
    const id = readUuid({ studentId }, "studentId", { required: true })!;
    const onlyTerm = termId === undefined || termId === null ? null : readUuid({ termId }, "termId", { required: true })!;
    const [student] = await rows<{ name: string }>(
      db,
      sql`select s.first_name || ' ' || s.last_name as name from students s
           where s.id = ${id} and s.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}`,
    );
    if (!student) return notFound("That student");

    const marks = await rows<{
      termId: string; termNumber: number; sessionId: string; sessionName: string; className: string | null;
      released: boolean; subjectId: string; subjectName: string; component: string; score: number;
    }>(
      db,
      sql`select t.id as "termId", t.number as "termNumber", t.session_id as "sessionId", a.name as "sessionName",
                 c.name as "className", ${releasedSql("e.class_id", "t.id")} as released,
                 sub.id as "subjectId", sub.name as "subjectName", sc.component, sc.score
            from scores sc
            join terms t on t.id = sc.term_id
            join academic_sessions a on a.id = t.session_id
            join subjects sub on sub.id = sc.subject_id
            left join enrollments e on e.student_id = sc.student_id and e.session_id = t.session_id
            left join classes c on c.id = e.class_id
           where sc.student_id = ${id} and sc.school_id = ${actor.schoolId}
             and ${markVisibility(actor, scope)}
             ${onlyTerm ? sql`and t.id = ${onlyTerm}` : sql``}
           order by a.starts_on, t.number, sub.name`,
    );

    const terms: TermResults[] = [];
    for (const m of marks) {
      let term = terms.find((t) => t.termId === m.termId);
      if (!term) {
        term = { termId: m.termId, termLabel: termLabel(m.termNumber, m.sessionName),
                 className: m.className, released: m.released, components: [], subjects: [] };
        terms.push(term);
      }
    }
    for (const term of terms) {
      const termMarks = marks.filter((m) => m.termId === term.termId);
      const scheme = await schemeForSession(db, actor.schoolId, termMarks[0].sessionId);
      term.components = scheme.components.map(({ key, label, max }) => ({ key, label, max: Number(max) }));
      const subjects = [...new Map(termMarks.map((m) => [m.subjectId, m.subjectName])).entries()];
      term.subjects = subjects.map(([subjectId, subjectName]) =>
        subjectResult(scheme, { subjectId, subjectName }, termMarks.filter((m) => m.subjectId === subjectId)),
      );
    }
    return ok({ studentId: id, name: student.name, terms });
  });
}

/** The signed-in student's own results (released terms only). */
export async function myResults(db: Db, actor: Actor, termId?: unknown): Promise<Result<StudentResults | null>> {
  const [me] = await rows<{ id: string }>(
    db, sql`select id from students where user_id = ${actor.userId} and school_id = ${actor.schoolId}`);
  if (!me) return ok(null);
  return studentResults(db, actor, "self", me.id, termId);
}

// ---------------------------------------------------------------- class score sheets

export type ScoreSheet = {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  termId: string;
  termLabel: string;
  released: boolean;
  components: { key: string; label: string; max: number }[];
  students: ({ studentId: string; admissionNo: string; name: string } & Omit<SubjectResult, "subjectId" | "subjectName">)[];
};

type SheetKey = { classId: string; subjectId: string; termId: string };

function readSheetKey(body: Record<string, unknown>): SheetKey {
  return {
    classId: readUuid(body, "classId", { required: true })!,
    subjectId: readUuid(body, "subjectId", { required: true })!,
    termId: readUuid(body, "termId", { required: true })!,
  };
}

/** Load a sheet the caller may work on, or the reason they can't. */
async function loadSheet(db: Db, actor: Actor, scope: Scope, key: SheetKey): Promise<Result<ScoreSheet>> {
  if (scope !== "school" && scope !== "assigned") return notFound("That class");
  const [cls] = await rows<{ name: string; teaches: boolean }>(
    db,
    sql`select c.name, ${scope === "assigned" ? teachesSql(actor, "c.id", "sub.id") : sql`true`} as teaches
          from classes c, subjects sub
         where c.id = ${key.classId} and c.school_id = ${actor.schoolId}
           and sub.id = ${key.subjectId} and sub.school_id = ${actor.schoolId}`,
  );
  if (!cls || !cls.teaches) return notFound("That class and subject");
  const term = await termInSchool(db, actor.schoolId, key.termId);
  if (!term) return notFound("That term");
  const [subject] = await rows<{ name: string }>(db, sql`select name from subjects where id = ${key.subjectId}`);
  const scheme = await schemeForSession(db, actor.schoolId, term.sessionId);

  const roster = await rows<{ studentId: string; admissionNo: string; name: string }>(
    db,
    sql`select s.id as "studentId", s.admission_no as "admissionNo", s.first_name || ' ' || s.last_name as name
          from enrollments e join students s on s.id = e.student_id
         where e.class_id = ${key.classId} and e.session_id = ${term.sessionId}
         order by s.last_name, s.first_name`,
  );
  const marks = await rows<{ studentId: string; component: string; score: number }>(
    db,
    sql`select sc.student_id as "studentId", sc.component, sc.score from scores sc
          join enrollments e on e.student_id = sc.student_id and e.class_id = ${key.classId} and e.session_id = ${term.sessionId}
         where sc.subject_id = ${key.subjectId} and sc.term_id = ${key.termId}`,
  );
  return ok({
    classId: key.classId,
    className: cls.name,
    subjectId: key.subjectId,
    subjectName: subject.name,
    termId: key.termId,
    termLabel: term.label,
    released: await isReleased(db, key.classId, key.termId),
    components: scheme.components,
    students: roster.map((st) => {
      const { components, complete, total, grade, remark } = subjectResult(
        scheme, { subjectId: key.subjectId, subjectName: subject.name }, marks.filter((m) => m.studentId === st.studentId));
      return { ...st, components, complete, total, grade, remark };
    }),
  });
}

/** One class's marks in one subject for one term. */
export function scoreSheet(db: Db, actor: Actor, scope: Scope, query: Record<string, unknown>): Promise<Result<ScoreSheet>> {
  return run(async () => loadSheet(db, actor, scope, readSheetKey(query)));
}

/**
 * Enter or correct marks on a sheet. Body: { classId, subjectId, termId,
 * entries: [{ studentId, component, score }] }; score null removes a mark.
 * All or nothing: one bad entry rejects the lot.
 */
export function saveScores(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<ScoreSheet>> {
  return run(async () => {
    const body = asBody(input);
    const key = readSheetKey(body);
    const sheet = await loadSheet(db, actor, scope, key);
    if (!sheet.ok) return sheet;
    if (sheet.data.released) return fail(409, FROZEN);
    if (!Array.isArray(body.entries) || body.entries.length === 0) throw new Invalid("entries must be a non-empty list.");
    if (body.entries.length > 2000) throw new Invalid("Send at most 2000 entries at a time.");

    const scheme = { components: sheet.data.components, gradeBoundaries: [] };
    const onRoll = new Set(sheet.data.students.map((st) => st.studentId));
    const entries = body.entries.map((raw, i) => {
      const entry = asBody(raw);
      const studentId = readUuid(entry, "studentId", { required: true })!;
      if (!onRoll.has(studentId)) throw new Invalid(`entries[${i}]: that student isn't in ${sheet.data.className} this session.`);
      const component = String(entry.component ?? "");
      if (entry.score === null) {
        if (!scheme.components.some((c) => c.key === component)) throw new Invalid(`entries[${i}]: unknown component.`);
        return { studentId, component, score: null };
      }
      const problem = checkMark(scheme, component, entry.score);
      if (problem) throw new Invalid(`entries[${i}]: ${problem}`);
      return { studentId, component, score: entry.score as number };
    });

    await db.transaction(async (tx) => {
      // Parents may already have seen these marks: record what changes.
      const target = `${key.classId}:${key.termId}`;
      const [{ wasReleased }] = await rows<{ wasReleased: boolean }>(
        tx,
        sql`select exists (select 1 from audit_log where school_id = ${actor.schoolId}
                            and action = 'results.released' and target_id = ${target}) as "wasReleased"`,
      );
      if (wasReleased) {
        const before = await rows<{ studentId: string; component: string; score: number }>(
          tx,
          sql`select student_id as "studentId", component, score from scores
               where subject_id = ${key.subjectId} and term_id = ${key.termId}
                 and student_id in (${sql.join([...new Set(entries.map((e) => e.studentId))].map((x) => sql`${x}`), sql`, `)})`,
        );
        const old = new Map(before.map((b) => [`${b.studentId}:${b.component}`, b.score]));
        const who = new Map(sheet.data.students.map((st) => [st.studentId, st]));
        const changes = entries
          .map((e) => ({ ...e, from: old.get(`${e.studentId}:${e.component}`) ?? null }))
          .filter((e) => e.from !== e.score)
          .map((e) => ({
            student: who.get(e.studentId)?.name, admissionNo: who.get(e.studentId)?.admissionNo,
            component: e.component, from: e.from, to: e.score,
          }));
        if (changes.length > 0) {
          await tx.insert(auditLog).values({
            schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
            action: "scores.changed_after_release", targetType: "class_term", targetId: target,
            details: {
              className: sheet.data.className, subject: sheet.data.subjectName, term: sheet.data.termLabel,
              changed: changes.length, changes: changes.slice(0, 200),
            },
          });
        }
      }
      for (const e of entries) {
        if (e.score === null) {
          await tx.execute(sql`delete from scores where student_id = ${e.studentId} and subject_id = ${key.subjectId}
                                 and term_id = ${key.termId} and component = ${e.component}`);
        } else {
          await tx.execute(sql`
            insert into scores (school_id, student_id, subject_id, term_id, component, score, entered_by)
            values (${actor.schoolId}, ${e.studentId}, ${key.subjectId}, ${key.termId}, ${e.component}, ${e.score}, ${actor.userId})
            on conflict (student_id, subject_id, term_id, component)
            do update set score = excluded.score, entered_by = excluded.entered_by, updated_at = now()`);
        }
      }
    });
    return loadSheet(db, actor, scope, key);
  });
}

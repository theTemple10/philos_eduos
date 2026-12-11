/**
 * Report comments (M2 step 2b, #15, #40): a teacher drafts (by hand, from
 * the comment bank, or with AI when it is switched on), then approves the
 * final text. Subject comments belong to whoever teaches that subject to the
 * student's class; a general comment (no subject) to the class's form teacher.
 *
 * Parents and students (`comments:read` at children/self scope) see only the
 * approved final text, and only once the term's results are released for
 * the student's class. Released comments are frozen, like scores.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Scope } from "../auth/permissions.ts";
import { termLabel } from "./assessment.ts";
import { asBody, fail, Invalid, notFound, ok, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { FROZEN, releasedSql } from "./results.ts";
import { teachesSql } from "./scores.ts";
import { studentReach } from "./students.ts";
import { termInSchool } from "./terms.ts";
import { auditLog } from "../db/v2/schema.ts";

export type CommentView = {
  id: string;
  studentId: string;
  studentName: string;
  subjectId: string | null;
  subjectName: string | null;
  termId: string;
  termLabel: string;
  rawNotes: string;
  scores: unknown;
  draft: string;
  finalText: string | null;
  status: "draft" | "approved";
  model: string;
  approvedAt: string | null;
  createdAt: string;
};
/** What a parent or student sees: the approved words, nothing behind them. */
export type FamilyCommentView = Pick<CommentView, "id" | "studentId" | "subjectName" | "termId" | "termLabel" | "finalText" | "approvedAt">;

/** May the caller see this comment? Aliases: rc, s (student), t (term), e (enrolment that session). */
function commentVisibility(actor: Actor, scope: Scope): SQL {
  switch (scope) {
    case "school":
      return sql`true`;
    case "assigned":
      return sql`(rc.subject_id is not null and ${teachesSql(actor, "e.class_id", "rc.subject_id")}
                  or rc.subject_id is null and exists (select 1 from classes fc where fc.id = e.class_id and fc.form_teacher_id = ${actor.membershipId}))`;
    case "children":
    case "self":
      return sql`rc.status = 'approved' and ${studentReach(actor, scope)} and ${releasedSql("e.class_id", "t.id")}`;
  }
}

function commentsQuery(actor: Actor, scope: Scope, filter: SQL): SQL {
  return sql`
    select rc.id, rc.student_id as "studentId", s.first_name || ' ' || s.last_name as "studentName",
           rc.subject_id as "subjectId", sub.name as "subjectName", rc.term_id as "termId",
           t.number as "termNumber", a.name as "sessionName",
           rc.raw_notes as "rawNotes", rc.scores, rc.draft, rc.final_text as "finalText", rc.status, rc.model,
           rc.approved_at as "approvedAt", rc.created_at as "createdAt",
           ${releasedSql("e.class_id", "t.id")} as released
      from report_comments rc
      join students s on s.id = rc.student_id
      join terms t on t.id = rc.term_id
      join academic_sessions a on a.id = t.session_id
      left join subjects sub on sub.id = rc.subject_id
      left join enrollments e on e.student_id = rc.student_id and e.session_id = t.session_id
     where rc.school_id = ${actor.schoolId} and ${commentVisibility(actor, scope)} ${filter}
     order by a.starts_on desc, t.number desc, s.last_name, s.first_name, sub.name nulls first`;
}

type Row = CommentView & { termNumber: number; sessionName: string; released: boolean };

function toView(r: Row): CommentView {
  const { termNumber, sessionName, released: _released, ...rest } = r;
  return { ...rest, termLabel: termLabel(termNumber, sessionName) };
}

/** Comments the caller may see. Query: studentId?, termId?, approved? ("true" = approved only). */
export function listComments(
  db: Db,
  actor: Actor,
  scope: Scope,
  query: { studentId?: unknown; termId?: unknown; approved?: unknown },
): Promise<Result<CommentView[] | FamilyCommentView[]>> {
  return run(async () => {
    const studentId = query.studentId == null ? null : readUuid({ studentId: query.studentId }, "studentId", { required: true })!;
    const termId = query.termId == null ? null : readUuid({ termId: query.termId }, "termId", { required: true })!;
    const filter = sql`${studentId ? sql`and rc.student_id = ${studentId}` : sql``}
                       ${termId ? sql`and rc.term_id = ${termId}` : sql``}
                       ${query.approved === "true" ? sql`and rc.status = 'approved'` : sql``}`;
    const found = (await rows<Row>(db, commentsQuery(actor, scope, filter))).map(toView);
    if (scope === "children" || scope === "self") {
      return ok(found.map(({ id, studentId, subjectName, termId, termLabel, finalText, approvedAt }) =>
        ({ id, studentId, subjectName, termId, termLabel, finalText, approvedAt })));
    }
    return ok(found);
  });
}

/**
 * Can the caller write this student's comment for this subject (or the
 * general comment) in this term? Returns the student's name and class, the
 * subject name, the term label and whether it's frozen.
 */
async function writable(db: Db, actor: Actor, scope: Scope, studentId: string, subjectId: string | null, termId: string) {
  const term = await termInSchool(db, actor.schoolId, termId);
  if (!term) return { problem: notFound("That term") };
  const [target] = await rows<{ name: string; classId: string | null; formTeacherId: string | null; subjectName: string | null }>(
    db,
    sql`select s.first_name || ' ' || s.last_name as name, e.class_id as "classId", c.form_teacher_id as "formTeacherId",
               ${subjectId ? sql`(select name from subjects where id = ${subjectId} and school_id = ${actor.schoolId})` : sql`null`} as "subjectName"
          from students s
          left join enrollments e on e.student_id = s.id and e.session_id = ${term.sessionId}
          left join classes c on c.id = e.class_id
         where s.id = ${studentId} and s.school_id = ${actor.schoolId}`,
  );
  if (!target) return { problem: notFound("That student") };
  if (subjectId && !target.subjectName) return { problem: notFound("That subject") };
  if (scope === "assigned") {
    const allowed = subjectId
      ? target.classId !== null &&
        (await rows(db, sql`select 1 from teaching_assignments where teacher_id = ${actor.membershipId}
                              and class_id = ${target.classId} and subject_id = ${subjectId}`)).length > 0
      : target.formTeacherId !== null && target.formTeacherId === actor.membershipId;
    if (!allowed) return { problem: notFound("That student") };
  } else if (scope !== "school") {
    return { problem: notFound("That student") };
  }
  const frozen = target.classId
    ? (await rows(db, sql`select 1 from result_releases where class_id = ${target.classId} and term_id = ${termId}`)).length > 0
    : false;
  return { target, term, frozen };
}

/** An existing comment the caller may change, or the reason they can't. */
async function editable(db: Db, actor: Actor, scope: Scope, id: string) {
  const [rc] = await rows<{ studentId: string; subjectId: string | null; termId: string; status: string }>(
    db,
    sql`select student_id as "studentId", subject_id as "subjectId", term_id as "termId", status
          from report_comments where id = ${id} and school_id = ${actor.schoolId}`,
  );
  if (!rc) return { problem: notFound("That comment") };
  const w = await writable(db, actor, scope, rc.studentId, rc.subjectId, rc.termId);
  if ("problem" in w) return { problem: notFound("That comment") };
  if (w.frozen) return { problem: fail(409, FROZEN) };
  return { rc };
}

type ScoresInput = { subject: string; score: number; max: number }[] | null;

function readScores(body: Record<string, unknown>): ScoresInput {
  const raw = body.scores;
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length > 40) throw new Invalid("scores must be a list (at most 40).");
  return raw.map((x, i) => {
    const s = asBody(x);
    if (typeof s.subject !== "string" || typeof s.score !== "number" || typeof s.max !== "number" || s.max <= 0) {
      throw new Invalid(`scores[${i}] must be { subject, score, max }.`);
    }
    return { subject: s.subject.slice(0, 60), score: s.score, max: s.max };
  });
}

async function getComment(db: Db, actor: Actor, id: string): Promise<CommentView> {
  const [row] = await rows<Row>(db, commentsQuery(actor, "school", sql`and rc.id = ${id}`));
  return toView(row);
}

const ALREADY_APPROVED =
  "This comment is already approved. Reopen it to make changes.";

type Key = { studentId: string; subjectId: string | null; termId: string };

/** The comment already written for this student, subject (or general) and term, if any. */
async function existing(db: Db, key: Key): Promise<{ id: string; status: string } | null> {
  const [found] = await rows<{ id: string; status: string }>(db, sql`
    select id, status from report_comments
     where student_id = ${key.studentId} and term_id = ${key.termId}
       and subject_id is not distinct from ${key.subjectId}
     order by created_at desc limit 1`);
  return found ?? null;
}

/**
 * One comment per student, subject (or general) and term: write the draft
 * into the existing one, or create it. Serialised per key, so two saves at
 * once can't make two comments. Refused once the comment is approved.
 */
async function putDraft(
  db: Db,
  actor: Actor,
  key: Key,
  fields: { draft: string; rawNotes: string; scores: ScoresInput; model: string },
): Promise<Result<string>> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`report_comment:${key.studentId}:${key.subjectId ?? "general"}:${key.termId}`}, 0))`);
    const found = await existing(tx, key);
    if (found?.status === "approved") return fail(409, ALREADY_APPROVED);
    const scores = fields.scores ? JSON.stringify(fields.scores) : null;
    if (found) {
      await tx.execute(sql`update report_comments
                              set draft = ${fields.draft}, raw_notes = ${fields.rawNotes}, scores = ${scores}::jsonb, model = ${fields.model}
                            where id = ${found.id}`);
      return ok(found.id);
    }
    const [created] = await rows<{ id: string }>(tx, sql`
      insert into report_comments (school_id, student_id, subject_id, term_id, raw_notes, scores, draft, model, created_by)
      values (${actor.schoolId}, ${key.studentId}, ${key.subjectId}, ${key.termId}, ${fields.rawNotes}, ${scores}::jsonb,
              ${fields.draft}, ${fields.model}, ${actor.userId})
      returning id`);
    return ok(created.id);
  });
}

/**
 * Body: { studentId, subjectId?, termId, draft, rawNotes?, scores? }.
 * Replaces the draft if this comment already has one.
 */
export function saveDraft(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<CommentView>> {
  return run(async () => {
    const body = asBody(input);
    const studentId = readUuid(body, "studentId", { required: true })!;
    const subjectId = readUuid(body, "subjectId", { nullable: true }) ?? null;
    const termId = readUuid(body, "termId", { required: true })!;
    const draft = readText(body, "draft", { required: true, max: 2000 })!;
    const rawNotes = readText(body, "rawNotes", { nullable: true, max: 2000 }) ?? "";
    const scores = readScores(body);
    const w = await writable(db, actor, scope, studentId, subjectId, termId);
    if ("problem" in w) return w.problem!;
    if (w.frozen) return fail(409, FROZEN);
    const put = await putDraft(db, actor, { studentId, subjectId, termId }, { draft, rawNotes, scores, model: "manual" });
    return put.ok ? ok(await getComment(db, actor, put.data)) : put;
  });
}

/** Body: { id, draft } */
export function updateDraft(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<CommentView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const draft = readText(body, "draft", { required: true, max: 2000 })!;
    const e = await editable(db, actor, scope, id);
    if ("problem" in e) return e.problem!;
    if (e.rc.status === "approved") return fail(409, ALREADY_APPROVED);
    await db.execute(sql`update report_comments set draft = ${draft} where id = ${id}`);
    return ok(await getComment(db, actor, id));
  });
}

/** Body: { id, finalText } */
export function approveComment(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<CommentView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const finalText = readText(body, "finalText", { required: true, max: 2000 })!;
    if (finalText.length < 20) return fail(400, "The final comment is too short to approve.");
    const e = await editable(db, actor, scope, id);
    if ("problem" in e) return e.problem!;
    if (e.rc.status === "approved") return fail(409, "That comment is already approved.");
    await db.execute(sql`update report_comments
                            set final_text = ${finalText}, status = 'approved', approved_by = ${actor.userId}, approved_at = now()
                          where id = ${id}`);
    return ok(await getComment(db, actor, id));
  });
}

/**
 * Body: { id }. Turns an approved comment back into a draft (its approved
 * text becomes the draft) so it can be corrected. Not once released.
 */
export function reopenComment(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<CommentView>> {
  return run(async () => {
    const id = readUuid(asBody(input), "id", { required: true })!;
    const e = await editable(db, actor, scope, id);
    if ("problem" in e) return e.problem!;
    if (e.rc.status !== "approved") return fail(409, "That comment is still a draft.");
    const before = await getComment(db, actor, id);
    await db.transaction(async (tx) => {
      await tx.execute(sql`update report_comments
                              set status = 'draft', draft = coalesce(final_text, draft), final_text = null,
                                  approved_by = null, approved_at = null
                            where id = ${id}`);
      // Approved words may have been read already: keep them.
      await tx.insert(auditLog).values({
        schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
        action: "comments.reopened", targetType: "student", targetId: e.rc.studentId,
        details: {
          commentId: id, student: before.studentName, subject: before.subjectName ?? "General comment",
          term: before.termLabel, approvedText: before.finalText, approvedAt: before.approvedAt,
        },
      });
    });
    return ok(await getComment(db, actor, id));
  });
}

/** Body: { id } */
export function deleteComment(db: Db, actor: Actor, scope: Scope, input: unknown): Promise<Result<{ id: string }>> {
  return run(async () => {
    const id = readUuid(asBody(input), "id", { required: true })!;
    const e = await editable(db, actor, scope, id);
    if ("problem" in e) return e.problem!;
    await db.execute(sql`delete from report_comments where id = ${id}`);
    return ok({ id });
  });
}

export type Drafter = (input: {
  studentName: string;
  subject: string;
  term: string;
  rawNotes: string;
  scores?: { subject: string; score: number; max: number }[];
}) => Promise<{ ok: true; draft: string; model: string } | { ok: false; status: number; error: string }>;

/**
 * Body: { studentId, subjectId?, termId, rawNotes, scores? }. Replaces the
 * draft if this comment already has one. The draft still needs the
 * teacher's approval.
 */
export function draftWithAI(db: Db, actor: Actor, scope: Scope, input: unknown, drafter: Drafter): Promise<Result<CommentView>> {
  return run(async () => {
    const body = asBody(input);
    const studentId = readUuid(body, "studentId", { required: true })!;
    const subjectId = readUuid(body, "subjectId", { nullable: true }) ?? null;
    const termId = readUuid(body, "termId", { required: true })!;
    const rawNotes = readText(body, "rawNotes", { required: true, max: 2000 })!;
    const scores = readScores(body);
    const w = await writable(db, actor, scope, studentId, subjectId, termId);
    if ("problem" in w) return w.problem!;
    if (w.frozen) return fail(409, FROZEN);
    // Don't spend an AI call on a comment that can't take a new draft.
    if ((await existing(db, { studentId, subjectId, termId }))?.status === "approved") return fail(409, ALREADY_APPROVED);

    const ai = await drafter({
      studentName: w.target.name,
      subject: w.target.subjectName ?? "General",
      term: w.term.label,
      rawNotes,
      scores: scores ?? undefined,
    });
    if (!ai.ok) {
      const passThrough = [422, 429, 502, 503] as const;
      return fail((passThrough as readonly number[]).includes(ai.status) ? (ai.status as (typeof passThrough)[number]) : 502, ai.error);
    }
    const put = await putDraft(db, actor, { studentId, subjectId, termId }, { draft: ai.draft, rawNotes, scores, model: ai.model });
    return put.ok ? ok(await getComment(db, actor, put.data)) : put;
  });
}

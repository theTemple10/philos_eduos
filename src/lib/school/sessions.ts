/**
 * Academic sessions and terms (M2 step 4, #27): `sessions:manage`.
 *
 * A school has sessions ("2026/2027"), each with up to three terms, and
 * at most one current session and one current term (in the current
 * session). Everyone in the school reads them; only managers change them.
 *
 * The current session decides each student's class (their enrolment in
 * it), so switching sessions is promotion time: students show no class
 * until the registrar enrols them in the new session.
 *
 * Deleting is refused once anything depends on a session or term, because
 * the database would otherwise cascade marks and comments away with it.
 */
import { sql } from "drizzle-orm";
import { auditLog } from "../db/v2/schema.ts";
import { termLabel } from "./assessment.ts";
import { Invalid, asBody, fail, notFound, ok, readDate, readText, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export type TermView = {
  id: string;
  sessionId: string;
  number: number;
  label: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};

export type SessionView = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
  terms: TermView[];
  /** Students enrolled in this session. */
  enrolled: number;
};

const MESSAGES = {
  sessions_school_name_uq: "Your school already has a session with that name.",
  sessions_dates_ck: "A session must end after it starts.",
  terms_session_number_uq: "That session already has that term.",
  terms_dates_ck: "A term must end after it starts.",
  terms_number_ck: "A term is number 1, 2 or 3.",
};

const SESSION_NAME_RE = /^\d{4}\/\d{4}$/;

function readSessionName(body: Record<string, unknown>, required: boolean): string | undefined {
  const name = readText(body, "name", { required, max: 9 });
  if (name === undefined || name === null) return undefined;
  if (!SESSION_NAME_RE.test(name) || Number(name.slice(5)) !== Number(name.slice(0, 4)) + 1) {
    throw new Invalid("name must be two consecutive years, like 2026/2027.");
  }
  return name;
}

function readTermNumber(body: Record<string, unknown>): number | undefined {
  const raw = body.number;
  if (raw === undefined) return undefined;
  if (raw !== 1 && raw !== 2 && raw !== 3) throw new Invalid("number must be 1, 2 or 3.");
  return raw;
}

async function audit(db: Db, actor: Actor, action: string, targetType: string, targetId: string, details: object) {
  await db.insert(auditLog).values({
    schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
    action, targetType, targetId, details,
  });
}

// ---------------------------------------------------------------- reading

export async function listSessions(db: Db, actor: Actor): Promise<SessionView[]> {
  const sessions = await rows<Omit<SessionView, "terms">>(db, sql`
    select a.id, a.name, a.starts_on as "startsOn", a.ends_on as "endsOn", a.is_current as "isCurrent",
           (select count(*)::int from enrollments e where e.session_id = a.id) as enrolled
      from academic_sessions a where a.school_id = ${actor.schoolId}
     order by a.starts_on desc`);
  const terms = await rows<Omit<TermView, "label">>(db, sql`
    select t.id, t.session_id as "sessionId", t.number, t.starts_on as "startsOn", t.ends_on as "endsOn",
           t.is_current as "isCurrent"
      from terms t where t.school_id = ${actor.schoolId} order by t.number`);
  return sessions.map((s) => ({
    ...s,
    terms: terms.filter((t) => t.sessionId === s.id).map((t) => ({ ...t, label: termLabel(t.number, s.name) })),
  }));
}

async function sessionInSchool(db: Db, actor: Actor, id: string) {
  const [row] = await rows<{ id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean }>(db, sql`
    select id, name, starts_on as "startsOn", ends_on as "endsOn", is_current as "isCurrent"
      from academic_sessions where id = ${id} and school_id = ${actor.schoolId}`);
  return row ?? null;
}

async function termRow(db: Db, actor: Actor, id: string) {
  const [row] = await rows<{ id: string; sessionId: string; number: number; startsOn: string; endsOn: string; isCurrent: boolean; sessionCurrent: boolean; sessionName: string }>(db, sql`
    select t.id, t.session_id as "sessionId", t.number, t.starts_on as "startsOn", t.ends_on as "endsOn",
           t.is_current as "isCurrent", a.is_current as "sessionCurrent", a.name as "sessionName"
      from terms t join academic_sessions a on a.id = t.session_id
     where t.id = ${id} and t.school_id = ${actor.schoolId}`);
  return row ?? null;
}

async function sessionView(db: Db, actor: Actor, id: string): Promise<SessionView> {
  return (await listSessions(db, actor)).find((s) => s.id === id)!;
}

/** A term must sit inside its session and not overlap the session's other terms. */
async function checkTermDates(db: Db, sessionId: string, startsOn: string, endsOn: string, exceptTermId: string | null) {
  // Before the query: a backwards daterange is an error in Postgres.
  if (endsOn <= startsOn) return "A term must end after it starts.";
  const [clash] = await rows<{ inside: boolean; overlaps: number | null }>(db, sql`
    select (${startsOn}::date >= a.starts_on and ${endsOn}::date <= a.ends_on) as inside,
           (select t.number from terms t
             where t.session_id = a.id and t.id is distinct from ${exceptTermId}::uuid
               and daterange(t.starts_on, t.ends_on, '[]') && daterange(${startsOn}::date, ${endsOn}::date, '[]')
             limit 1) as overlaps
      from academic_sessions a where a.id = ${sessionId}`);
  if (!clash.inside) return "A term must fall within its session's dates.";
  if (clash.overlaps) return `Those dates overlap term ${clash.overlaps}.`;
  return null;
}

// ---------------------------------------------------------------- sessions

/** Body: { name: "2026/2027", startsOn, endsOn, current? }. */
export async function createSession(db: Db, actor: Actor, input: unknown): Promise<Result<SessionView>> {
  return run(async () => {
    const body = asBody(input);
    const name = readSessionName(body, true)!;
    const startsOn = readDate(body, "startsOn");
    const endsOn = readDate(body, "endsOn");
    if (!startsOn || !endsOn) throw new Invalid("startsOn and endsOn are required.");
    const id = await db.transaction(async (tx) => {
      if (body.current === true) await tx.execute(sql`update academic_sessions set is_current = false where school_id = ${actor.schoolId} and is_current`);
      const [row] = await rows<{ id: string }>(tx, sql`
        insert into academic_sessions (school_id, name, starts_on, ends_on, is_current)
        values (${actor.schoolId}, ${name}, ${startsOn}, ${endsOn}, ${body.current === true}) returning id`);
      if (body.current === true) await tx.execute(sql`update terms set is_current = false where school_id = ${actor.schoolId} and is_current`);
      await audit(tx, actor, "sessions.created", "session", row.id, { name, startsOn, endsOn, current: body.current === true });
      return row.id;
    });
    return ok(await sessionView(db, actor, id));
  }, MESSAGES);
}

/**
 * Body: { id, name?, startsOn?, endsOn?, current?: true }. Making a session
 * current ends the previous one's current term too.
 */
export async function updateSession(db: Db, actor: Actor, input: unknown): Promise<Result<SessionView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const existing = await sessionInSchool(db, actor, id);
    if (!existing) return notFound("That session");
    const name = readSessionName(body, false);
    const startsOn = readDate(body, "startsOn") ?? existing.startsOn;
    const endsOn = readDate(body, "endsOn") ?? existing.endsOn;
    if (body.current !== undefined && body.current !== true) throw new Invalid("current can only be set to true; make another session current instead.");
    const makeCurrent = body.current === true && !existing.isCurrent;
    if (!name && startsOn === existing.startsOn && endsOn === existing.endsOn && !makeCurrent) throw new Invalid("Nothing to update.");

    const [outside] = await rows<{ n: number }>(db, sql`
      select count(*)::int as n from terms where session_id = ${id} and (starts_on < ${startsOn}::date or ends_on > ${endsOn}::date)`);
    if (outside.n > 0) return fail(409, "Some of this session's terms fall outside those dates. Change the terms first.");

    await db.transaction(async (tx) => {
      if (makeCurrent) {
        await tx.execute(sql`update academic_sessions set is_current = false where school_id = ${actor.schoolId} and is_current`);
        await tx.execute(sql`update terms set is_current = false where school_id = ${actor.schoolId} and is_current`);
      }
      await tx.execute(sql`update academic_sessions
        set name = ${name ?? existing.name}, starts_on = ${startsOn}, ends_on = ${endsOn},
            is_current = ${makeCurrent || existing.isCurrent}
        where id = ${id}`);
      await audit(tx, actor, makeCurrent ? "sessions.made_current" : "sessions.updated", "session", id, {
        from: { name: existing.name, startsOn: existing.startsOn, endsOn: existing.endsOn },
        to: { name: name ?? existing.name, startsOn, endsOn },
      });
    });
    return ok(await sessionView(db, actor, id));
  }, MESSAGES);
}

/** Only an empty session: not current, no enrolments, and no term in use. */
export async function deleteSession(db: Db, actor: Actor, id: string | null): Promise<Result<{ id: string }>> {
  return run(async () => {
    const sessionId = readUuid({ id }, "id", { required: true })!;
    const existing = await sessionInSchool(db, actor, sessionId);
    if (!existing) return notFound("That session");
    if (existing.isCurrent) return fail(409, "You can't delete the current session.");
    const [{ n }] = await rows<{ n: number }>(db, sql`select count(*)::int as n from enrollments where session_id = ${sessionId}`);
    if (n > 0) return fail(409, "Students are enrolled in this session, so it can't be deleted.");
    for (const term of await rows<{ id: string }>(db, sql`select id from terms where session_id = ${sessionId}`)) {
      const used = await termUsage(db, term.id);
      if (used) return fail(409, `A term in this session has ${used}, so it can't be deleted.`);
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from academic_sessions where id = ${sessionId}`);
      await audit(tx, actor, "sessions.deleted", "session", sessionId, { name: existing.name });
    });
    return ok({ id: sessionId });
  });
}

// ---------------------------------------------------------------- terms

/** What depends on a term, in words, or null if nothing does. */
async function termUsage(db: Db, termId: string): Promise<string | null> {
  const [u] = await rows<Record<string, number>>(db, sql`select
    (select count(*)::int from scores where term_id = ${termId}) as scores,
    (select count(*)::int from report_comments where term_id = ${termId}) as comments,
    (select count(*)::int from attendance where term_id = ${termId}) as attendance,
    (select count(*)::int from result_releases where term_id = ${termId}) as releases,
    (select count(*)::int from fee_schedules where term_id = ${termId}) as fees,
    (select count(*)::int from invoices where term_id = ${termId}) as invoices`);
  const used = Object.entries({
    scores: "marks", comments: "report comments", attendance: "attendance records",
    releases: "released results", fees: "fee schedules", invoices: "invoices",
  }).filter(([key]) => u[key] > 0).map(([, words]) => words);
  return used.length ? used.join(", ") : null;
}

/** Body: { sessionId, number: 1|2|3, startsOn, endsOn, current? }. */
export async function createTerm(db: Db, actor: Actor, input: unknown): Promise<Result<SessionView>> {
  return run(async () => {
    const body = asBody(input);
    const sessionId = readUuid(body, "sessionId", { required: true })!;
    const number = readTermNumber(body);
    if (!number) throw new Invalid("number is required.");
    const startsOn = readDate(body, "startsOn");
    const endsOn = readDate(body, "endsOn");
    if (!startsOn || !endsOn) throw new Invalid("startsOn and endsOn are required.");
    const session = await sessionInSchool(db, actor, sessionId);
    if (!session) return notFound("That session");
    const problem = await checkTermDates(db, sessionId, startsOn, endsOn, null);
    if (problem) return fail(400, problem);
    if (body.current === true && !session.isCurrent) return fail(409, "Make the session current first.");

    await db.transaction(async (tx) => {
      if (body.current === true) await tx.execute(sql`update terms set is_current = false where school_id = ${actor.schoolId} and is_current`);
      const [row] = await rows<{ id: string }>(tx, sql`
        insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
        values (${actor.schoolId}, ${sessionId}, ${number}, ${startsOn}, ${endsOn}, ${body.current === true}) returning id`);
      await audit(tx, actor, "terms.created", "term", row.id, { session: session.name, number, startsOn, endsOn });
    });
    return ok(await sessionView(db, actor, sessionId));
  }, MESSAGES);
}

/** Body: { id, startsOn?, endsOn?, current?: true }. A current term must be in the current session. */
export async function updateTerm(db: Db, actor: Actor, input: unknown): Promise<Result<SessionView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const term = await termRow(db, actor, id);
    if (!term) return notFound("That term");
    const startsOn = readDate(body, "startsOn") ?? term.startsOn;
    const endsOn = readDate(body, "endsOn") ?? term.endsOn;
    if (body.current !== undefined && body.current !== true) throw new Invalid("current can only be set to true; make another term current instead.");
    const makeCurrent = body.current === true && !term.isCurrent;
    if (startsOn === term.startsOn && endsOn === term.endsOn && !makeCurrent) throw new Invalid("Nothing to update.");
    if (makeCurrent && !term.sessionCurrent) return fail(409, "Make the session current first.");
    if (startsOn !== term.startsOn || endsOn !== term.endsOn) {
      const problem = await checkTermDates(db, term.sessionId, startsOn, endsOn, id);
      if (problem) return fail(400, problem);
    }

    await db.transaction(async (tx) => {
      if (makeCurrent) await tx.execute(sql`update terms set is_current = false where school_id = ${actor.schoolId} and is_current`);
      await tx.execute(sql`update terms set starts_on = ${startsOn}, ends_on = ${endsOn}, is_current = ${makeCurrent || term.isCurrent} where id = ${id}`);
      await audit(tx, actor, makeCurrent ? "terms.made_current" : "terms.updated", "term", id, {
        term: termLabel(term.number, term.sessionName),
        from: { startsOn: term.startsOn, endsOn: term.endsOn },
        to: { startsOn, endsOn },
      });
    });
    return ok(await sessionView(db, actor, term.sessionId));
  }, MESSAGES);
}

/** Only a term nothing depends on, and not the current one. */
export async function deleteTerm(db: Db, actor: Actor, id: string | null): Promise<Result<{ id: string }>> {
  return run(async () => {
    const termId = readUuid({ id }, "id", { required: true })!;
    const term = await termRow(db, actor, termId);
    if (!term) return notFound("That term");
    if (term.isCurrent) return fail(409, "You can't delete the current term.");
    const used = await termUsage(db, termId);
    if (used) return fail(409, `This term has ${used}, so it can't be deleted.`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from terms where id = ${termId}`);
      await audit(tx, actor, "terms.deleted", "term", termId, { term: termLabel(term.number, term.sessionName) });
    });
    return ok({ id: termId });
  });
}

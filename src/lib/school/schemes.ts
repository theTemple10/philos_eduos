/**
 * The assessment scheme a school marks and grades with (M2 step 4, #27):
 * `school:configure`. Everyone in the school can read it.
 *
 * A school has an optional default scheme, and each session may have its
 * own; otherwise the platform default applies (D3: CA 20 + CA 20 + Exam 60,
 * WAEC key).
 *
 * Grades and labels can change at any time: they only change how totals
 * are shown. What is marked (component keys and maximums) is locked once
 * marks exist in a session the change would affect, so existing marks never
 * become meaningless.
 */
import { sql } from "drizzle-orm";
import { auditLog } from "../db/v2/schema.ts";
import { DEFAULT_SCHEME, parseScheme, sameComponents, schemeFrom, type Scheme } from "./assessment.ts";
import { asBody, fail, notFound, ok, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";

export type SchemeView = {
  /** null = the school's default. */
  sessionId: string | null;
  /** Where the scheme in force comes from. */
  source: "session" | "school" | "platform";
  scheme: Scheme;
  /** Marks exist under this scheme, so its components can't change. */
  componentsLocked: boolean;
};

async function stored(db: Db, schoolId: string, sessionId: string | null) {
  const [row] = await rows<{ components: unknown; gradeBoundaries: unknown }>(db, sql`
    select components, grade_boundaries as "gradeBoundaries" from assessment_schemes
     where school_id = ${schoolId} and ${sessionId ? sql`session_id = ${sessionId}` : sql`session_id is null`}`);
  return row ?? null;
}

/** Sessions whose marks follow the scheme at this level. */
function affectedSessions(schoolId: string, sessionId: string | null) {
  return sessionId
    ? sql`select ${sessionId}::uuid`
    : sql`select a.id from academic_sessions a where a.school_id = ${schoolId}
            and not exists (select 1 from assessment_schemes x where x.session_id = a.id)`;
}

async function hasMarks(db: Db, schoolId: string, sessionId: string | null): Promise<boolean> {
  const [row] = await rows<{ any: boolean }>(db, sql`
    select exists (select 1 from scores sc join terms t on t.id = sc.term_id
                    where t.session_id in (${affectedSessions(schoolId, sessionId)})) as any`);
  return row.any;
}

/** The scheme in force for a session (or the school's default when sessionId is null). */
async function effective(db: Db, schoolId: string, sessionId: string | null): Promise<{ scheme: Scheme; source: SchemeView["source"] }> {
  if (sessionId) {
    const own = await stored(db, schoolId, sessionId);
    if (own) return { scheme: schemeFrom(own), source: "session" };
  }
  const school = await stored(db, schoolId, null);
  return school ? { scheme: schemeFrom(school), source: "school" } : { scheme: DEFAULT_SCHEME, source: "platform" };
}

async function sessionOk(db: Db, actor: Actor, sessionId: string | null) {
  if (!sessionId) return true;
  const [row] = await rows(db, sql`select 1 from academic_sessions where id = ${sessionId} and school_id = ${actor.schoolId}`);
  return Boolean(row);
}

/** ?sessionId=… for a session's scheme; none for the school's default. */
export async function getScheme(db: Db, actor: Actor, sessionId: string | null): Promise<Result<SchemeView>> {
  return run(async () => {
    const id = readUuid({ sessionId }, "sessionId", { nullable: true }) ?? null;
    if (!(await sessionOk(db, actor, id))) return notFound("That session");
    const { scheme, source } = await effective(db, actor.schoolId, id);
    return ok({ sessionId: id, source, scheme, componentsLocked: await hasMarks(db, actor.schoolId, id) });
  });
}

/** Body: { sessionId?: id | null, components, gradeBoundaries }. */
export async function saveScheme(db: Db, actor: Actor, input: unknown): Promise<Result<SchemeView>> {
  return run(async () => {
    const body = asBody(input);
    const sessionId = readUuid(body, "sessionId", { nullable: true }) ?? null;
    if (!(await sessionOk(db, actor, sessionId))) return notFound("That session");
    const parsed = parseScheme(body);
    if (!parsed.ok) return fail(400, parsed.error);

    const before = await effective(db, actor.schoolId, sessionId);
    if (!sameComponents(before.scheme, parsed.scheme) && (await hasMarks(db, actor.schoolId, sessionId))) {
      return fail(409, "Marks have already been entered under this scheme, so its components can't change. You can still change grades and labels.");
    }

    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from assessment_schemes where school_id = ${actor.schoolId}
                             and ${sessionId ? sql`session_id = ${sessionId}` : sql`session_id is null`}`);
      await tx.execute(sql`insert into assessment_schemes (school_id, session_id, components, grade_boundaries)
        values (${actor.schoolId}, ${sessionId}, ${JSON.stringify(parsed.scheme.components)}::jsonb,
                ${JSON.stringify(parsed.scheme.gradeBoundaries)}::jsonb)`);
      await tx.insert(auditLog).values({
        schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
        action: "scheme.saved", targetType: sessionId ? "session" : "school", targetId: sessionId ?? actor.schoolId,
        details: { from: before.scheme, to: parsed.scheme },
      });
    });
    return getScheme(db, actor, sessionId);
  });
}

/**
 * Drop a session's own scheme (or the school default), falling back to the
 * next level. Refused if that would change what existing marks mean.
 */
export async function resetScheme(db: Db, actor: Actor, sessionId: string | null): Promise<Result<SchemeView>> {
  return run(async () => {
    const id = readUuid({ sessionId }, "sessionId", { nullable: true }) ?? null;
    if (!(await sessionOk(db, actor, id))) return notFound("That session");
    const own = await stored(db, actor.schoolId, id);
    if (!own) return getScheme(db, actor, id);

    // What applies afterwards: for a session, the school's default; for the school, the platform's.
    const fallback = id ? (await effective(db, actor.schoolId, null)).scheme : DEFAULT_SCHEME;
    if (!sameComponents(schemeFrom(own), fallback) && (await hasMarks(db, actor.schoolId, id))) {
      return fail(409, "Marks have already been entered under this scheme, and the one it would fall back to marks different components.");
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from assessment_schemes where school_id = ${actor.schoolId}
                             and ${id ? sql`session_id = ${id}` : sql`session_id is null`}`);
      await tx.insert(auditLog).values({
        schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
        action: "scheme.reset", targetType: id ? "session" : "school", targetId: id ?? actor.schoolId,
        details: { removed: schemeFrom(own) },
      });
    });
    return getScheme(db, actor, id);
  });
}

/** Terms and the assessment scheme that applies to them (#27). */
import { sql } from "drizzle-orm";
import { schemeFrom, termLabel, type Scheme } from "./assessment.ts";
import { rows, type Db } from "./common.ts";

export type TermInfo = {
  id: string;
  sessionId: string;
  number: number;
  sessionName: string;
  label: string;
  startsOn: string;
  endsOn: string;
};

/** A term of this school, or null. */
export async function termInSchool(db: Db, schoolId: string, termId: string): Promise<TermInfo | null> {
  const [t] = await rows<Omit<TermInfo, "label">>(
    db,
    sql`select t.id, t.session_id as "sessionId", t.number, a.name as "sessionName",
               t.starts_on as "startsOn", t.ends_on as "endsOn"
          from terms t join academic_sessions a on a.id = t.session_id
         where t.id = ${termId} and t.school_id = ${schoolId}`,
  );
  return t ? { ...t, label: termLabel(t.number, t.sessionName) } : null;
}

/** The term a date falls in, if any. */
export async function termForDate(db: Db, schoolId: string, date: string): Promise<string | null> {
  const [t] = await rows<{ id: string }>(
    db,
    sql`select id from terms where school_id = ${schoolId} and ${date}::date between starts_on and ends_on
         order by starts_on limit 1`,
  );
  return t?.id ?? null;
}

/** The session's own scheme, else the school's default, else D3. */
export async function schemeForSession(db: Db, schoolId: string, sessionId: string): Promise<Scheme> {
  const [stored] = await rows<{ components: unknown; gradeBoundaries: unknown }>(
    db,
    sql`select components, grade_boundaries as "gradeBoundaries" from assessment_schemes
         where school_id = ${schoolId} and (session_id = ${sessionId} or session_id is null)
         order by session_id nulls last limit 1`,
  );
  return schemeFrom(stored);
}

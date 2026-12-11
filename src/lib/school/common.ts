/**
 * Shared pieces of the school data layer (M2 step 2b, #15).
 *
 * The modules in src/lib/school hold the database logic behind the school
 * API routes. They take the database and the caller as arguments and import
 * nothing through "@/", so `npm run test:db` can run them against the
 * rehearsal Postgres. Routes stay thin: permission check, parse, call, reply.
 */
import { sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { ScopeActor } from "../auth/scope-sql.ts";

export type Db = PgDatabase<PgQueryResultHKT, any, any>;

/** The caller, taken from their active membership (never from the request). */
export type Actor = ScopeActor & { email?: string };

// ---------------------------------------------------------------- results

/**
 * 401/423 are for student sign-in only (wrong secret, locked login);
 * 422/429/502/503 only pass through from an outside service (the AI drafter).
 */
export type Fail = { ok: false; status: 400 | 401 | 403 | 404 | 409 | 422 | 423 | 429 | 502 | 503; error: string };
export type Result<T> = { ok: true; data: T } | Fail;

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const fail = (status: Fail["status"], error: string): Fail => ({ ok: false, status, error });

/** Out of scope and missing look the same, so a refusal reveals nothing. */
export const notFound = (what: string): Fail => fail(404, `${what} was not found.`);

// ---------------------------------------------------------------- input

/** Thrown by the readers below; `run` turns it into a 400. */
export class Invalid extends Error {}

type Body = Record<string, unknown>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** A JSON object body, or Invalid. */
export function asBody(value: unknown): Body {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Invalid("Send a JSON object.");
  return value as Body;
}

/**
 * A trimmed string. undefined when absent; null when sent as null or "" and
 * `nullable`; Invalid when required and missing, not a string, or too long.
 */
export function readText(
  body: Body,
  key: string,
  { required = false, nullable = false, max = 100 } = {},
): string | null | undefined {
  const raw = body[key];
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    if (required) throw new Invalid(`${key} is required.`);
    if (raw === undefined) return undefined;
    if (nullable) return null;
    throw new Invalid(`${key} can't be empty.`);
  }
  if (typeof raw !== "string") throw new Invalid(`${key} must be text.`);
  const value = raw.trim();
  if (value.length > max) throw new Invalid(`${key} must be at most ${max} characters.`);
  return value;
}

export function readUuid(body: Body, key: string, { required = false, nullable = false } = {}): string | null | undefined {
  const raw = body[key];
  if (raw === undefined || raw === null || raw === "") {
    if (required) throw new Invalid(`${key} is required.`);
    if (raw === undefined) return undefined;
    if (nullable) return null;
    throw new Invalid(`${key} can't be empty.`);
  }
  if (!isUuid(raw)) throw new Invalid(`${key} must be a valid id.`);
  return raw;
}

/** A calendar date as YYYY-MM-DD. */
export function readDate(body: Body, key: string, { nullable = false } = {}): string | null | undefined {
  const raw = body[key];
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") {
    if (nullable) return null;
    throw new Invalid(`${key} can't be empty.`);
  }
  if (typeof raw !== "string" || !DATE_RE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
    throw new Invalid(`${key} must be a date like 2014-09-30.`);
  }
  return raw;
}

export function readPositiveInt(body: Body, key: string, { nullable = false, max = 10_000 } = {}): number | null | undefined {
  const raw = body[key];
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") {
    if (nullable) return null;
    throw new Invalid(`${key} can't be empty.`);
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > max) {
    throw new Invalid(`${key} must be a whole number from 1 to ${max}.`);
  }
  return raw;
}

export function readOneOf<T extends string>(body: Body, key: string, allowed: readonly T[]): T | undefined {
  const raw = body[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !(allowed as readonly string[]).includes(raw)) {
    throw new Invalid(`${key} must be one of: ${allowed.join(", ")}.`);
  }
  return raw as T;
}

// ---------------------------------------------------------------- database errors

/** The Postgres error behind a (possibly Drizzle-wrapped) error. */
export function pgError(err: unknown): { code?: string; constraint?: string } {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown } | null;
  if (e && typeof e.code === "string") return { code: e.code, constraint: e.constraint_name };
  if (e && e.cause) return pgError(e.cause);
  return {};
}

/**
 * Run a data-layer operation: Invalid → 400, and the database's own rules
 * (unique, foreign key, check) → 400/409 with a readable message.
 */
export async function run<T>(
  op: () => Promise<Result<T>>,
  messages: Record<string, string> = {},
): Promise<Result<T>> {
  try {
    return await op();
  } catch (err) {
    if (err instanceof Invalid) return fail(400, err.message);
    const { code, constraint } = pgError(err);
    const message = constraint ? messages[constraint] : undefined;
    if (code === "23505") return fail(409, message ?? "That already exists.");
    if (code === "23503") return fail(409, message ?? "Other records still depend on this.");
    if (code === "23514") return fail(400, message ?? "That value isn't allowed.");
    throw err;
  }
}

// ---------------------------------------------------------------- shared SQL

/** The school's current academic session id, or null if none is set. */
export async function currentSessionId(db: Db, schoolId: string): Promise<string | null> {
  const rows = (await db.execute(
    sql`select id from academic_sessions where school_id = ${schoolId} and is_current`,
  )) as unknown as { id: string }[];
  return rows[0]?.id ?? null;
}

/** Joins a student alias `s` to their current-session enrolment `e` (left join). */
export const CURRENT_ENROLMENT: SQL = sql.raw(`
  left join (enrollments e join academic_sessions cur on cur.id = e.session_id and cur.is_current)
         on e.student_id = s.id`);

/** Rows from a raw query, typed, as a plain array (postgres.js returns an array subclass). */
export async function rows<T>(db: Db, query: SQL): Promise<T[]> {
  return Array.from((await db.execute(query)) as unknown as T[]);
}

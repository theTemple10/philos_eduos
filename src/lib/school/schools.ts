/**
 * Schools, as the platform super-admin runs them (M2 step 3, #15): list,
 * create and suspend. Each school's own address is /s/<slug>.
 */
import { sql } from "drizzle-orm";
import { CURRICULA, auditLog, schools } from "../db/v2/schema.ts";
import { Invalid, asBody, notFound, ok, readOneOf, readText, readUuid, rows, run, type Db, type Result } from "./common.ts";

export type SchoolSummary = {
  id: string;
  name: string;
  slug: string;
  curriculum: string;
  status: string;
  createdAt: string;
  members: number;
  students: number;
  /** Active school admins; 0 means the school still needs its first one. */
  admins: number;
};

/** A platform administrator, for the audit log. */
export type PlatformActor = { userId: string; email?: string };

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const SUMMARY = sql`
  select s.id, s.name, s.slug, s.curriculum, s.status, s.created_at as "createdAt",
         (select count(*)::int from memberships m where m.school_id = s.id and m.status = 'active') as members,
         (select count(*)::int from students st where st.school_id = s.id and st.status = 'active') as students,
         (select count(*)::int from memberships m where m.school_id = s.id and m.status = 'active' and m.role = 'school_admin') as admins
    from schools s`;

export async function listSchools(db: Db): Promise<SchoolSummary[]> {
  return rows<SchoolSummary>(db, sql`${SUMMARY} order by s.name`);
}

/** Public: an active school's name for its sign-in page, or null. */
export async function schoolBySlug(db: Db, slug: string): Promise<{ name: string; slug: string } | null> {
  if (!SLUG_RE.test(slug)) return null;
  const [row] = await rows<{ name: string; slug: string }>(db, sql`select name, slug from schools where slug = ${slug} and status = 'active'`);
  return row ?? null;
}

/** Body: { name, slug, curriculum }. The slug becomes the school's address, /s/<slug>. */
export async function createSchool(db: Db, admin: PlatformActor, input: unknown): Promise<Result<SchoolSummary>> {
  return run(async () => {
    const body = asBody(input);
    const name = readText(body, "name", { required: true, max: 120 })!;
    if (name.length < 2) throw new Invalid("name must be at least 2 characters.");
    const slug = readText(body, "slug", { required: true, max: 48 })!.toLowerCase();
    if (slug.length < 2 || !SLUG_RE.test(slug)) {
      throw new Invalid("slug must be 2–48 lowercase letters, digits and single hyphens, like prudence-high.");
    }
    const curriculum = readOneOf(body, "curriculum", CURRICULA);
    if (!curriculum) throw new Invalid("curriculum is required.");

    const id = await db.transaction(async (tx) => {
      const [row] = await tx.insert(schools).values({ name, slug, curriculum }).returning({ id: schools.id });
      await tx.insert(auditLog).values({
        schoolId: row.id, actorId: admin.userId, actorEmail: admin.email ?? null,
        action: "schools.created", targetType: "school", targetId: row.id, details: { name, slug, curriculum },
      });
      return row.id;
    });
    const [summary] = await rows<SchoolSummary>(db, sql`${SUMMARY} where s.id = ${id}`);
    return ok(summary);
  }, { schools_slug_uq: "Another school already uses that address." });
}

/**
 * Body: { id, status: "active" | "suspended" }. A suspended school's members
 * can't sign in or use the API until it is reactivated; nothing is deleted.
 */
export async function setSchoolStatus(db: Db, admin: PlatformActor, input: unknown): Promise<Result<SchoolSummary>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const status = readOneOf(body, "status", ["active", "suspended"] as const);
    if (!status) throw new Invalid("status is required.");
    const changed = await db.transaction(async (tx) => {
      const [row] = await rows<{ name: string }>(tx, sql`update schools set status = ${status} where id = ${id} returning name`);
      if (!row) return false;
      await tx.insert(auditLog).values({
        schoolId: id, actorId: admin.userId, actorEmail: admin.email ?? null,
        action: status === "suspended" ? "schools.suspended" : "schools.reactivated",
        targetType: "school", targetId: id, details: { name: row.name },
      });
      return true;
    });
    if (!changed) return notFound("That school");
    const [summary] = await rows<SchoolSummary>(db, sql`${SUMMARY} where s.id = ${id}`);
    return ok(summary);
  });
}

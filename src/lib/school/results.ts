/**
 * Releasing a class's term results (owner decision, 2026-12-11; migration
 * 0003). Parents and students see a term's scores and approved comments only
 * once their class's results for that term are released. While released,
 * that class-term's scores and comments are frozen. Release and withdrawal
 * need `results:release` (school admin) and are audited.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { auditLog, resultReleases } from "../db/v2/schema.ts";
import type { Scope } from "../auth/permissions.ts";
import { classReach } from "./classes.ts";
import { asBody, notFound, ok, readUuid, rows, run, type Actor, type Db, type Result } from "./common.ts";
import { termInSchool } from "./terms.ts";

/** SQL: are the results for this class and term released? (Column expressions, e.g. `e.class_id`.) */
export function releasedSql(classExpr: string, termExpr: string): SQL {
  return sql.raw(`exists (select 1 from result_releases rr where rr.class_id = ${classExpr} and rr.term_id = ${termExpr})`);
}

export async function isReleased(db: Db, classId: string, termId: string): Promise<boolean> {
  const found = await rows(db, sql`select 1 from result_releases where class_id = ${classId} and term_id = ${termId}`);
  return found.length > 0;
}

export const FROZEN = "These results are released to parents. Ask the school admin to withdraw the release before changing them.";

export type ReleaseView = { classId: string; className: string; released: boolean; releasedAt: string | null };

/** Release status of each class the caller reaches, for one term. */
export function listReleases(db: Db, actor: Actor, scope: Scope, termId: unknown): Promise<Result<ReleaseView[]>> {
  return run(async () => {
    const id = readUuid({ termId }, "termId", { required: true })!;
    if (!(await termInSchool(db, actor.schoolId, id))) return notFound("That term");
    return ok(
      await rows<ReleaseView>(
        db,
        sql`select c.id as "classId", c.name as "className", rr.term_id is not null as released,
                   rr.released_at as "releasedAt"
              from classes c
              left join result_releases rr on rr.class_id = c.id and rr.term_id = ${id}
             where c.school_id = ${actor.schoolId} and ${classReach(actor, scope)}
             order by c.name`,
      ),
    );
  });
}

async function classAndTerm(db: Db, actor: Actor, input: unknown) {
  const body = asBody(input);
  const classId = readUuid(body, "classId", { required: true })!;
  const termId = readUuid(body, "termId", { required: true })!;
  const [cls] = await rows<{ name: string }>(
    db,
    sql`select name from classes where id = ${classId} and school_id = ${actor.schoolId}`,
  );
  const term = await termInSchool(db, actor.schoolId, termId);
  return { classId, termId, cls, term };
}

export function releaseResults(db: Db, actor: Actor, input: unknown): Promise<Result<ReleaseView>> {
  return run(async () => {
    const { classId, termId, cls, term } = await classAndTerm(db, actor, input);
    if (!cls) return notFound("That class");
    if (!term) return notFound("That term");
    const released = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(resultReleases)
        .values({ schoolId: actor.schoolId, classId, termId, releasedBy: actor.userId })
        .onConflictDoNothing()
        .returning({ releasedAt: resultReleases.releasedAt });
      if (inserted[0]) {
        await tx.insert(auditLog).values({
          schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
          action: "results.released", targetType: "class_term", targetId: `${classId}:${termId}`,
          details: { className: cls.name, term: term.label },
        });
      }
      const [row] = await rows<{ releasedAt: string }>(
        tx, sql`select released_at as "releasedAt" from result_releases where class_id = ${classId} and term_id = ${termId}`);
      return row;
    });
    return ok({ classId, className: cls.name, released: true, releasedAt: released.releasedAt });
  });
}

export function withdrawRelease(db: Db, actor: Actor, input: unknown): Promise<Result<ReleaseView>> {
  return run(async () => {
    const { classId, termId, cls, term } = await classAndTerm(db, actor, input);
    if (!cls) return notFound("That class");
    if (!term) return notFound("That term");
    const withdrawn = await db.transaction(async (tx) => {
      const deleted = await tx
        .delete(resultReleases)
        .where(and(eq(resultReleases.classId, classId), eq(resultReleases.termId, termId)))
        .returning({ classId: resultReleases.classId });
      if (!deleted[0]) return false;
      await tx.insert(auditLog).values({
        schoolId: actor.schoolId, actorId: actor.userId, actorEmail: actor.email ?? null,
        action: "results.withdrawn", targetType: "class_term", targetId: `${classId}:${termId}`,
        details: { className: cls.name, term: term.label },
      });
      return true;
    });
    if (!withdrawn) return notFound("A release for that class and term");
    return ok({ classId, className: cls.name, released: false, releasedAt: null });
  });
}

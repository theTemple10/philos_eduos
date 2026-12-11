/**
 * Reading the audit log (M2 step 7, #15): `audit:read`, the school admin.
 * The log is append-only (migration 0002's trigger); entries are written
 * by the actions themselves, e.g. "staff.role_changed", "credential.locked".
 * A school sees its own entries only, newest first, a page at a time.
 */
import { sql } from "drizzle-orm";
import { asBody, Invalid, ok, rows, run, type Actor, type Db, type Result } from "./common.ts";

import { AUDIT_AREAS } from "./audit-labels.ts";

export { AUDIT_AREAS, AUDIT_LABELS } from "./audit-labels.ts";

export type AuditEntry = {
  id: number;
  action: string;
  actorId: string | null;
  actorEmail: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};

export type AuditPage = { entries: AuditEntry[]; nextBefore: number | null };

const PAGE = 50;

/** Query: area? (one of AUDIT_AREAS), targetId?, before? (an entry id, for the next page). */
export function listAudit(db: Db, actor: Actor, query: Record<string, unknown> = {}): Promise<Result<AuditPage>> {
  return run(async () => {
    const q = asBody(query);
    const area = q.area == null || q.area === "" ? null : String(q.area);
    if (area !== null && !(AUDIT_AREAS as readonly string[]).includes(area)) throw new Invalid("Unknown area.");
    const targetId = q.targetId == null || q.targetId === "" ? null : String(q.targetId).slice(0, 100);
    const before = q.before == null || q.before === "" ? null : Number(q.before);
    if (before !== null && (!Number.isInteger(before) || before <= 0)) throw new Invalid("before must be an entry id.");

    const found = await rows<AuditEntry>(
      db,
      sql`select al.id::int as id, al.action, al.actor_id as "actorId", al.actor_email as "actorEmail",
                 u.name as "actorName", al.target_type as "targetType", al.target_id as "targetId",
                 al.details, al.created_at as "createdAt"
            from audit_log al left join users u on u.id = al.actor_id
           where al.school_id = ${actor.schoolId}
             ${area ? sql`and al.action like ${`${area}.%`}` : sql``}
             ${targetId ? sql`and al.target_id = ${targetId}` : sql``}
             ${before ? sql`and al.id < ${before}` : sql``}
           order by al.id desc
           limit ${PAGE + 1}`,
    );
    const more = found.length > PAGE;
    const entries = found.slice(0, PAGE);
    return ok({ entries, nextBefore: more ? entries[entries.length - 1].id : null });
  });
}

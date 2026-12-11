import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { reply, serverError } from "@/lib/api/reply";
import { listAudit } from "@/lib/school/audit";

/**
 * The school's audit log, newest first (M2 step 7): `audit:read`, the school admin.
 * ?area=<one of AUDIT_AREAS>  ?targetId=<id>  ?before=<entry id> for the next page.
 * Replies { entries, nextBefore }.
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("audit:read");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    return reply(await listAudit(db, actorOf(auth.ctx), Object.fromEntries(q.entries())));
  } catch (err) {
    return serverError("GET /api/audit", err);
  }
}

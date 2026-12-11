import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { db } from "@/lib/db";
import { isSchoolRole, scopeFor, type Permission, type SchoolRole, type Scope } from "./permissions";
import { CONTEXT_SQL, classScopeQuery, studentScopeQuery, type ScopeActor, type ScopeQuery } from "./scope-sql";

/**
 * Server-side access checks for the v2 schema (M2, docs/m2-plan.md §4).
 * Routes move over to these in M2 step 2b, a group at a time.
 *
 * Rules:
 * - School and role always come from the session's ACTIVE membership,
 *   never from the request body or query.
 * - A suspended school behaves as if the user had no school.
 * - Refusals reveal nothing: "not found" when a record is out of scope.
 */

export type SchoolContext = {
  userId: string;
  email: string;
  schoolId: string;
  schoolSlug: string;
  membershipId: string;
  role: SchoolRole;
  /** A student who must replace the password or PIN they were issued before doing anything else. */
  mustChangeSecret: boolean;
};

type Denied = { ok: false; response: NextResponse };

const unauthorized = (): Denied => ({
  ok: false,
  response: NextResponse.json({ error: "You must be signed in to do that." }, { status: 401 }),
});
const forbidden = (message = "You don't have permission to do that."): Denied => ({
  ok: false,
  response: NextResponse.json({ error: message }, { status: 403 }),
});

/** Until a student replaces an issued secret, only changing it (PUT /api/credentials) is allowed. */
const mustChangeFirst = () => forbidden("Choose your own password or PIN before you continue.");

type ContextRow = {
  user_id: string;
  email: string;
  platform_role: string | null;
  membership_id: string | null;
  role: string | null;
  school_id: string | null;
  school_slug: string | null;
  school_status: string | null;
  must_change: boolean;
};

async function run(query: ScopeQuery | { text: string; params: string[] }) {
  return db.$client.unsafe(query.text, query.params);
}

async function currentRow(): Promise<ContextRow | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const rows = (await run({ text: CONTEXT_SQL, params: [user.id] })) as unknown as ContextRow[];
  return rows[0] ?? null;
}

/** Platform console (/admin): super-admins only. */
export async function requirePlatformAdmin(): Promise<
  { ok: true; userId: string; email: string } | Denied
> {
  const row = await currentRow();
  if (!row) return unauthorized();
  if (row.platform_role !== "super_admin") return forbidden("Only platform administrators can do that.");
  return { ok: true, userId: row.user_id, email: row.email };
}

/**
 * The caller's school context, or a 401/403 response. Use
 * `requirePermission` in routes; this is for pages that only need to know
 * who is signed in and where.
 */
export async function requireSchoolContext(): Promise<{ ok: true; ctx: SchoolContext } | Denied> {
  const row = await currentRow();
  if (!row) return unauthorized();
  if (!row.membership_id || !row.school_id || row.school_status !== "active" || !isSchoolRole(row.role)) {
    return forbidden("Your account isn't linked to an active school.");
  }
  return {
    ok: true,
    ctx: {
      userId: row.user_id,
      email: row.email,
      schoolId: row.school_id,
      schoolSlug: row.school_slug ?? "",
      membershipId: row.membership_id,
      role: row.role,
      mustChangeSecret: row.must_change,
    },
  };
}

/**
 * The first line of every school API route:
 *
 *   const auth = await requirePermission("scores:write");
 *   if (!auth.ok) return auth.response;
 *   if (!(await canAccessStudent(auth, studentId))) return notFound();
 */
export async function requirePermission(
  permission: Permission,
): Promise<{ ok: true; ctx: SchoolContext; scope: Scope } | Denied> {
  const result = await requireSchoolContext();
  if (!result.ok) return result;
  if (result.ctx.mustChangeSecret) return mustChangeFirst();
  const scope = scopeFor(result.ctx.role, permission);
  if (!scope) return forbidden();
  return { ok: true, ctx: result.ctx, scope };
}

/**
 * Like `requirePermission`, for reads several roles need for different
 * reasons (e.g. the teacher list: staff, classes or assignments managers).
 * Grants the first permission the caller holds, in the order given.
 */
export async function requireAnyPermission(
  permissions: Permission[],
): Promise<{ ok: true; ctx: SchoolContext; scope: Scope } | Denied> {
  const result = await requireSchoolContext();
  if (!result.ok) return result;
  if (result.ctx.mustChangeSecret) return mustChangeFirst();
  for (const permission of permissions) {
    const scope = scopeFor(result.ctx.role, permission);
    if (scope) return { ok: true, ctx: result.ctx, scope };
  }
  return forbidden();
}

/** The caller as the school data layer (src/lib/school) takes it. */
export function actorOf(ctx: SchoolContext): ScopeActor & { email: string } {
  return { schoolId: ctx.schoolId, userId: ctx.userId, membershipId: ctx.membershipId, email: ctx.email };
}

type Granted = { ctx: SchoolContext; scope: Scope };

/** Is this student within the caller's scope for the permission they hold? */
export async function canAccessStudent({ ctx, scope }: Granted, studentId: string): Promise<boolean> {
  const rows = await run(studentScopeQuery(scope, studentId, ctx));
  return rows.length > 0;
}

/** Is this class within the caller's scope? */
export async function canAccessClass({ ctx, scope }: Granted, classId: string): Promise<boolean> {
  const rows = await run(classScopeQuery(scope, classId, ctx));
  return rows.length > 0;
}

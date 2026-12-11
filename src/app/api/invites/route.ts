import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAnyPermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createInvite, invitableRoles, listInvites, revokeInvite, type Inviter } from "@/lib/school/invites";

/** The caller as an inviter: staff:manage invites staff, guardians:manage invites parents. */
async function inviter(): Promise<{ ok: true; inviter: Inviter } | { ok: false; response: NextResponse }> {
  const auth = await requireAnyPermission(["staff:manage", "guardians:manage"]);
  if (!auth.ok) return auth;
  const { ctx } = auth;
  return {
    ok: true,
    inviter: { userId: ctx.userId, email: ctx.email, schoolId: ctx.schoolId, canInvite: invitableRoles(ctx.role) },
  };
}

/** The school's invites for the roles the caller may issue. */
export async function GET() {
  try {
    const me = await inviter();
    if (!me.ok) return me.response;
    return NextResponse.json(await listInvites(db, me.inviter.schoolId!, me.inviter.canInvite));
  } catch (err) {
    return serverError("GET /api/invites", err);
  }
}

/**
 * Body: { email, role, studentIds? } (studentIds: a parent's children).
 * Replies with the code, once; share it with the person (or the join link).
 */
export async function POST(request: Request) {
  try {
    const me = await inviter();
    if (!me.ok) return me.response;
    return reply(await createInvite(db, me.inviter, await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/invites", err);
  }
}

/** ?id=<invite id>. Unused invites only. */
export async function DELETE(request: Request) {
  try {
    const me = await inviter();
    if (!me.ok) return me.response;
    return reply(await revokeInvite(db, me.inviter, new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/invites", err);
  }
}

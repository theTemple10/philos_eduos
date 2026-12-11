import { db } from "@/lib/db";
import { actorOf, requireAnyPermission, requirePermission, requireSchoolContext } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { changeOwnSecret, issueCredential, listCredentials, unlockCredential } from "@/lib/school/credentials";
import { studentAuth } from "@/lib/supabase/admin";

/**
 * Student logins (M2 step 6, #28): src/lib/school/credentials.ts.
 * GET ?classId=   students in reach with their login state
 */
export async function GET(request: Request) {
  try {
    const auth = await requireAnyPermission(["credentials:manage", "credentials:unlock"]);
    if (!auth.ok) return auth.response;
    const classId = new URL(request.url).searchParams.get("classId") || undefined;
    return reply(await listCredentials(db, actorOf(auth.ctx), auth.scope, { classId }));
  } catch (err) {
    return serverError("GET /api/credentials", err);
  }
}

/** Body: { studentId, kind: "password" | "pin" }. Issues or resets a login; the secret is in the response, once. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("credentials:manage");
    if (!auth.ok) return auth.response;
    return reply(await issueCredential(db, actorOf(auth.ctx), await readJson(request), studentAuth), 201);
  } catch (err) {
    return serverError("POST /api/credentials", err);
  }
}

/** Body: { studentId }. Unlocks a login locked by wrong guesses. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("credentials:unlock");
    if (!auth.ok) return auth.response;
    return reply(await unlockCredential(db, actorOf(auth.ctx), auth.scope, await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/credentials", err);
  }
}

/**
 * Body: { current, next }. A student changes their own password or PIN.
 * Deliberately not behind requirePermission: it is the one thing a student
 * who must change an issued secret is allowed to do.
 */
export async function PUT(request: Request) {
  try {
    const me = await requireSchoolContext();
    if (!me.ok) return me.response;
    if (me.ctx.role !== "student") return reply({ ok: false, status: 403, error: "Only students change a password or PIN here." });
    return reply(await changeOwnSecret(db, actorOf(me.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PUT /api/credentials", err);
  }
}

import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createTerm, deleteTerm, updateTerm } from "@/lib/school/sessions";

// Terms are read with their session: GET /api/sessions.

/** Body: { sessionId, number: 1|2|3, startsOn, endsOn, current? }. Replies with the session. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("sessions:manage");
    if (!auth.ok) return auth.response;
    return reply(await createTerm(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/terms", err);
  }
}

/** Body: { id, startsOn?, endsOn?, current?: true }. Replies with the session. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("sessions:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateTerm(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/terms", err);
  }
}

/** ?id=… Only a term nothing depends on. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("sessions:manage");
    if (!auth.ok) return auth.response;
    return reply(await deleteTerm(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/terms", err);
  }
}

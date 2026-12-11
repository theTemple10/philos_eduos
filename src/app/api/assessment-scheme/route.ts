import { db } from "@/lib/db";
import { actorOf, requirePermission, requireSchoolContext } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { getScheme, resetScheme, saveScheme } from "@/lib/school/schemes";

/** ?sessionId=… for that session's scheme; none for the school default. Any member. */
export async function GET(request: Request) {
  try {
    const me = await requireSchoolContext();
    if (!me.ok) return me.response;
    return reply(await getScheme(db, actorOf(me.ctx), new URL(request.url).searchParams.get("sessionId")));
  } catch (err) {
    return serverError("GET /api/assessment-scheme", err);
  }
}

/** Body: { sessionId?: id | null, components, gradeBoundaries }. school:configure. */
export async function PUT(request: Request) {
  try {
    const auth = await requirePermission("school:configure");
    if (!auth.ok) return auth.response;
    return reply(await saveScheme(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PUT /api/assessment-scheme", err);
  }
}

/** ?sessionId=… Drops that level's own scheme so the next one applies. school:configure. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("school:configure");
    if (!auth.ok) return auth.response;
    return reply(await resetScheme(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("sessionId")));
  } catch (err) {
    return serverError("DELETE /api/assessment-scheme", err);
  }
}

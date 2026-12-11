import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission, requireSchoolContext } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createSession, deleteSession, listSessions, updateSession } from "@/lib/school/sessions";

/** The school's sessions, each with its terms. Any member. */
export async function GET() {
  try {
    const me = await requireSchoolContext();
    if (!me.ok) return me.response;
    return NextResponse.json(await listSessions(db, actorOf(me.ctx)));
  } catch (err) {
    return serverError("GET /api/sessions", err);
  }
}

/** Body: { name: "2026/2027", startsOn, endsOn, current? }. sessions:manage. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("sessions:manage");
    if (!auth.ok) return auth.response;
    return reply(await createSession(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/sessions", err);
  }
}

/** Body: { id, name?, startsOn?, endsOn?, current?: true }. sessions:manage. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("sessions:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateSession(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/sessions", err);
  }
}

/** ?id=… Only a session nothing depends on. sessions:manage. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("sessions:manage");
    if (!auth.ok) return auth.response;
    return reply(await deleteSession(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/sessions", err);
  }
}

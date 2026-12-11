import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission, requireSchoolContext } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createSubject, deleteSubject, listSubjects, updateSubject } from "@/lib/school/subjects";

/** The school's subjects. Any member. */
export async function GET() {
  try {
    const me = await requireSchoolContext();
    if (!me.ok) return me.response;
    return NextResponse.json(await listSubjects(db, actorOf(me.ctx)));
  } catch (err) {
    return serverError("GET /api/subjects", err);
  }
}

/** Body: { name, code? }. subjects:manage. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("subjects:manage");
    if (!auth.ok) return auth.response;
    return reply(await createSubject(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/subjects", err);
  }
}

/** Body: { id, name?, code? }. subjects:manage. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("subjects:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateSubject(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/subjects", err);
  }
}

/** ?id=… Refused once the subject has marks. subjects:manage. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("subjects:manage");
    if (!auth.ok) return auth.response;
    return reply(await deleteSubject(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/subjects", err);
  }
}

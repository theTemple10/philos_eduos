import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createClass, deleteClass, listClasses, updateClass } from "@/lib/school/classes";

/** The classes holding students the caller may see (all of them, for school staff). */
export async function GET() {
  try {
    const auth = await requirePermission("students:read");
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listClasses(db, actorOf(auth.ctx), auth.scope));
  } catch (err) {
    return serverError("GET /api/classes", err);
  }
}

/** Body: { level, arm?, capacity?, formTeacherId? } */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("classes:manage");
    if (!auth.ok) return auth.response;
    return reply(await createClass(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/classes", err);
  }
}

/** Body: { id, level?, arm?, capacity?, formTeacherId? } (null clears capacity or form teacher). */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("classes:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateClass(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/classes", err);
  }
}

/** ?id=<class id> */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("classes:manage");
    if (!auth.ok) return auth.response;
    const id = new URL(request.url).searchParams.get("id");
    return reply(await deleteClass(db, actorOf(auth.ctx), id));
  } catch (err) {
    return serverError("DELETE /api/classes", err);
  }
}

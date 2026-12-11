import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { isUuid } from "@/lib/school/common";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { addAssignment, listAssignments, removeAssignment } from "@/lib/school/subjects";

/**
 * Teaching assignments (?classId=… or ?teacherId=… to narrow). assignments:manage.
 * A teacher's own assignments come with GET /api/teachers?byUser=true.
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("assignments:manage");
    if (!auth.ok) return auth.response;
    const params = new URL(request.url).searchParams;
    const classId = params.get("classId");
    const teacherId = params.get("teacherId");
    if ((classId && !isUuid(classId)) || (teacherId && !isUuid(teacherId))) {
      return NextResponse.json({ error: "classId and teacherId must be valid ids." }, { status: 400 });
    }
    return NextResponse.json(await listAssignments(db, actorOf(auth.ctx), { classId, teacherId }));
  } catch (err) {
    return serverError("GET /api/assignments", err);
  }
}

/** Body: { teacherId (membership id), classId, subjectId }. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("assignments:manage");
    if (!auth.ok) return auth.response;
    return reply(await addAssignment(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/assignments", err);
  }
}

/** ?id=… */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("assignments:manage");
    if (!auth.ok) return auth.response;
    return reply(await removeAssignment(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/assignments", err);
  }
}

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requireAnyPermission, requirePermission, requireSchoolContext } from "@/lib/auth/context";
import { reply, serverError } from "@/lib/api/reply";
import { listTeachers, ownTeacherRecord, removeTeacher } from "@/lib/school/teachers";

/**
 * ?byUser=true  the signed-in teacher's own record (or null for other roles)
 * otherwise     the school's teachers, for those who manage staff, classes or assignments
 *
 * Appointing a teacher is an invite (M2 step 3); assigning classes and
 * subjects is a school-admin tool (step 4). Neither lives here any more.
 */
export async function GET(request: Request) {
  try {
    if (new URL(request.url).searchParams.get("byUser") === "true") {
      const me = await requireSchoolContext();
      if (!me.ok) return me.response;
      if (me.ctx.role !== "teacher") return NextResponse.json(null);
      return NextResponse.json(await ownTeacherRecord(db, actorOf(me.ctx)));
    }
    const auth = await requireAnyPermission(["staff:manage", "classes:manage", "assignments:manage"]);
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listTeachers(db, actorOf(auth.ctx)));
  } catch (err) {
    return serverError("GET /api/teachers", err);
  }
}

/** ?id=<membership id>. Ends the teacher's membership; see removeTeacher. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("staff:manage");
    if (!auth.ok) return auth.response;
    const id = new URL(request.url).searchParams.get("id");
    return reply(await removeTeacher(db, actorOf(auth.ctx), id));
  } catch (err) {
    return serverError("DELETE /api/teachers", err);
  }
}

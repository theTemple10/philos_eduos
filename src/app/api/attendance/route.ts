import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { markAttendance, register, studentAttendance } from "@/lib/school/attendance";

/**
 * ?studentId=<id>              one student's attendance, newest first
 * ?date=YYYY-MM-DD[&classId=]  that day's register (school staff and teachers)
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("attendance:read");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    const actor = actorOf(auth.ctx);
    if (q.get("studentId")) return reply(await studentAttendance(db, actor, auth.scope, q.get("studentId")));
    if (q.get("date")) return reply(await register(db, actor, auth.scope, { date: q.get("date"), classId: q.get("classId") }));
    return NextResponse.json({ error: "Provide studentId or date." }, { status: 400 });
  } catch (err) {
    return serverError("GET /api/attendance", err);
  }
}

/** Body: { studentId, date, status } (present, absent, late or excused). Marking again changes the mark. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("attendance:write");
    if (!auth.ok) return auth.response;
    return reply(await markAttendance(db, actorOf(auth.ctx), auth.scope, await readJson(request)));
  } catch (err) {
    return serverError("POST /api/attendance", err);
  }
}

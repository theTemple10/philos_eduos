import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { enrolStudents, promotionView, setStudentsStatus } from "@/lib/school/enrolment";

/** Current and previous session, and the active students with no class this session. students:manage. */
export async function GET() {
  try {
    const auth = await requirePermission("students:manage");
    if (!auth.ok) return auth.response;
    return NextResponse.json(await promotionView(db, actorOf(auth.ctx)));
  } catch (err) {
    return serverError("GET /api/enrolments", err);
  }
}

/** Body: { studentIds, classId }. Enrols them in that class for the current session. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("students:manage");
    if (!auth.ok) return auth.response;
    return reply(await enrolStudents(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("POST /api/enrolments", err);
  }
}

/** Body: { studentIds, status: active | graduated | withdrawn }. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("students:manage");
    if (!auth.ok) return auth.response;
    return reply(await setStudentsStatus(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/enrolments", err);
  }
}

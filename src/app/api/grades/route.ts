import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { myResults, saveScores, scoreSheet, studentResults } from "@/lib/school/scores";
import { NextResponse } from "next/server";

/**
 * ?myGrades=true[&termId=]               the signed-in student's released results
 * ?studentId=<id>[&termId=]              a student's results, as far as the caller may see them
 * ?classId=&subjectId=&termId=           a class score sheet (school staff, or the subject's teacher)
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("scores:read");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    const actor = actorOf(auth.ctx);
    if (q.get("myGrades") === "true") return reply(await myResults(db, actor, q.get("termId")));
    if (q.get("studentId")) return reply(await studentResults(db, actor, auth.scope, q.get("studentId"), q.get("termId")));
    if (q.get("classId")) {
      return reply(
        await scoreSheet(db, actor, auth.scope, {
          classId: q.get("classId"), subjectId: q.get("subjectId"), termId: q.get("termId"),
        }),
      );
    }
    return NextResponse.json({ error: "Provide myGrades, studentId, or classId with subjectId and termId." }, { status: 400 });
  } catch (err) {
    return serverError("GET /api/grades", err);
  }
}

/**
 * Enter or correct marks on one class sheet:
 * { classId, subjectId, termId, entries: [{ studentId, component, score }] }; score null removes a mark.
 */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("scores:write");
    if (!auth.ok) return auth.response;
    return reply(await saveScores(db, actorOf(auth.ctx), auth.scope, await readJson(request)));
  } catch (err) {
    return serverError("POST /api/grades", err);
  }
}

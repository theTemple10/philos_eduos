import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { listReleases, releaseResults, withdrawRelease } from "@/lib/school/results";

/** ?termId=<id>: which of the caller's classes have that term's results released. */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("scores:read");
    if (!auth.ok) return auth.response;
    const termId = new URL(request.url).searchParams.get("termId");
    return reply(await listReleases(db, actorOf(auth.ctx), auth.scope, termId));
  } catch (err) {
    return serverError("GET /api/results", err);
  }
}

/** Release a class's term results to parents and students. Body: { classId, termId } */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("results:release");
    if (!auth.ok) return auth.response;
    return reply(await releaseResults(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("POST /api/results", err);
  }
}

/** Withdraw a release (to correct a mark). ?classId=&termId= */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("results:release");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    return reply(await withdrawRelease(db, actorOf(auth.ctx), { classId: q.get("classId"), termId: q.get("termId") }));
  } catch (err) {
    return serverError("DELETE /api/results", err);
  }
}

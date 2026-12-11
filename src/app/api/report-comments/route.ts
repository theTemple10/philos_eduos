import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { REPORT_COMMENT_ACTIONS } from "@/lib/report-comments/actions";
import { draftReportComment } from "@/lib/ai/report-comment";
import {
  approveComment,
  deleteComment,
  draftWithAI,
  listComments,
  reopenComment,
  saveDraft,
  updateDraft,
} from "@/lib/school/comments";

/**
 * ?studentId=&termId=&approved=true (all optional): comments the caller may see.
 * Parents and students get only approved text, once the term's results are released.
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("comments:read");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    return reply(
      await listComments(db, actorOf(auth.ctx), auth.scope, {
        studentId: q.get("studentId"), termId: q.get("termId"), approved: q.get("approved"),
      }),
    );
  } catch (err) {
    return serverError("GET /api/report-comments", err);
  }
}

/** { action, ...fields }: see REPORT_COMMENT_ACTIONS and src/lib/school/comments.ts. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("comments:write");
    if (!auth.ok) return auth.response;
    const body = await readJson(request);
    const action = body && typeof body === "object" ? (body as { action?: unknown }).action : undefined;
    const actor = actorOf(auth.ctx);
    switch (action) {
      case REPORT_COMMENT_ACTIONS.saveDraft:
        return reply(await saveDraft(db, actor, auth.scope, body), 201);
      case REPORT_COMMENT_ACTIONS.updateDraft:
        return reply(await updateDraft(db, actor, auth.scope, body));
      case REPORT_COMMENT_ACTIONS.approve:
        return reply(await approveComment(db, actor, auth.scope, body));
      case REPORT_COMMENT_ACTIONS.reopen:
        return reply(await reopenComment(db, actor, auth.scope, body));
      case REPORT_COMMENT_ACTIONS.delete:
        return reply(await deleteComment(db, actor, auth.scope, body));
      case REPORT_COMMENT_ACTIONS.draftWithAI:
        return reply(await draftWithAI(db, actor, auth.scope, body, draftReportComment), 201);
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (err) {
    return serverError("POST /api/report-comments", err);
  }
}

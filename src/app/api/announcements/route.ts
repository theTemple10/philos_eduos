import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { deleteAnnouncement, listAnnouncements, postAnnouncement } from "@/lib/school/announcements";

/** The announcements meant for the caller: their audience, and their classes' announcements. */
export async function GET() {
  try {
    const auth = await requirePermission("announcements:read");
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listAnnouncements(db, actorOf(auth.ctx), auth.ctx.role));
  } catch (err) {
    return serverError("GET /api/announcements", err);
  }
}

/** Body: { title, body, audience?, classId? }. Teachers must name one of their classes. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("announcements:write");
    if (!auth.ok) return auth.response;
    return reply(await postAnnouncement(db, actorOf(auth.ctx), auth.scope, await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/announcements", err);
  }
}

/** ?id=<announcement id>. The author, or the school admin. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("announcements:write");
    if (!auth.ok) return auth.response;
    const id = new URL(request.url).searchParams.get("id");
    return reply(await deleteAnnouncement(db, actorOf(auth.ctx), auth.ctx.role, id));
  } catch (err) {
    return serverError("DELETE /api/announcements", err);
  }
}

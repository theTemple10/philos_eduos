import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { listContacts, listMessages, markRead, sendMessage, unreadCount } from "@/lib/school/messages";

/**
 * ?unreadCount=true  { count }
 * ?contacts=true     the people the caller may message
 * otherwise          the caller's sent and received messages, newest first
 */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("messages:send");
    if (!auth.ok) return auth.response;
    const q = new URL(request.url).searchParams;
    const actor = actorOf(auth.ctx);
    if (q.get("unreadCount") === "true") return NextResponse.json(await unreadCount(db, actor));
    if (q.get("contacts") === "true") return NextResponse.json(await listContacts(db, actor, auth.ctx.role));
    return NextResponse.json(await listMessages(db, actor));
  } catch (err) {
    return serverError("GET /api/messages", err);
  }
}

/** Body: { recipientId, body }. Parents and students may message staff only. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("messages:send");
    if (!auth.ok) return auth.response;
    return reply(await sendMessage(db, actorOf(auth.ctx), auth.ctx.role, await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/messages", err);
  }
}

/** Body: { id }. Marks a message you received as read. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("messages:send");
    if (!auth.ok) return auth.response;
    return reply(await markRead(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/messages", err);
  }
}

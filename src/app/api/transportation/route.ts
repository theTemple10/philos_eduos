import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { addTransport, listTransport, removeTransport, updateTransport } from "@/lib/school/transport";

/** Bus records for the students the caller may see (all, their children, or themself). */
export async function GET() {
  try {
    const auth = await requirePermission("transport:read");
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listTransport(db, actorOf(auth.ctx), auth.scope));
  } catch (err) {
    return serverError("GET /api/transportation", err);
  }
}

/** Body: { studentId, busNumber, route, driverName, driverPhone } */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("transport:manage");
    if (!auth.ok) return auth.response;
    return reply(await addTransport(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/transportation", err);
  }
}

/** Body: { id, status?, location?: { lat, lng }, busNumber?, route?, driverName?, driverPhone? } */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("transport:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateTransport(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/transportation", err);
  }
}

/** ?id=<transport record id> */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("transport:manage");
    if (!auth.ok) return auth.response;
    return reply(await removeTransport(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/transportation", err);
  }
}

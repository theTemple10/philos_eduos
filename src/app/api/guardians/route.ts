import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { linkGuardian, listParents, unlinkGuardian, updateGuardian } from "@/lib/school/guardians";

/** The school's parents, each with their linked children. guardians:manage. */
export async function GET() {
  try {
    const auth = await requirePermission("guardians:manage");
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listParents(db, actorOf(auth.ctx)));
  } catch (err) {
    return serverError("GET /api/guardians", err);
  }
}

/** Body: { parentUserId, studentId, relationship? }. Links a parent to a child. */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission("guardians:manage");
    if (!auth.ok) return auth.response;
    return reply(await linkGuardian(db, actorOf(auth.ctx), await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/guardians", err);
  }
}

/** Body: { parentUserId, studentId, relationship } (null clears it). */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("guardians:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateGuardian(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/guardians", err);
  }
}

/** ?parentUserId=&studentId= removes the link. The parent stays a member of the school. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("guardians:manage");
    if (!auth.ok) return auth.response;
    const params = new URL(request.url).searchParams;
    return reply(await unlinkGuardian(db, actorOf(auth.ctx), {
      parentUserId: params.get("parentUserId"),
      studentId: params.get("studentId"),
    }));
  } catch (err) {
    return serverError("DELETE /api/guardians", err);
  }
}

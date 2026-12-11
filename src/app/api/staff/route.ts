import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { listStaff, updateStaff } from "@/lib/school/staff";

/** The school's staff (?includeLeft=true adds people who have left). staff:manage. */
export async function GET(request: Request) {
  try {
    const auth = await requirePermission("staff:manage");
    if (!auth.ok) return auth.response;
    const includeLeft = new URL(request.url).searchParams.get("includeLeft") === "true";
    return NextResponse.json(await listStaff(db, actorOf(auth.ctx), { includeLeft }));
  } catch (err) {
    return serverError("GET /api/staff", err);
  }
}

/** Body: { id (membership), role?, status?: active | suspended | left }. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePermission("staff:manage");
    if (!auth.ok) return auth.response;
    return reply(await updateStaff(db, actorOf(auth.ctx), await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/staff", err);
  }
}

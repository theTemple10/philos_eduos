import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { createSchool, listSchools, setSchoolStatus } from "@/lib/school/schools";

/** Platform console: every school, with member counts. */
export async function GET() {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listSchools(db));
  } catch (err) {
    return serverError("GET /api/platform/schools", err);
  }
}

/** Body: { name, slug, curriculum }. */
export async function POST(request: Request) {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    return reply(await createSchool(db, auth, await readJson(request)), 201);
  } catch (err) {
    return serverError("POST /api/platform/schools", err);
  }
}

/** Body: { id, status: "active" | "suspended" }. */
export async function PATCH(request: Request) {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    return reply(await setSchoolStatus(db, auth, await readJson(request)));
  } catch (err) {
    return serverError("PATCH /api/platform/schools", err);
  }
}

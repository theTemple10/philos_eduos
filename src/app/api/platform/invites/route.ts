import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { isUuid } from "@/lib/school/common";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { PLATFORM_INVITABLE, createInvite, listInvites, revokeInvite, type Inviter } from "@/lib/school/invites";

const platform = (auth: { userId: string; email: string }): Inviter => ({
  userId: auth.userId,
  email: auth.email,
  schoolId: null,
  canInvite: PLATFORM_INVITABLE,
});

/** ?schoolId=… : that school's school-admin invites. */
export async function GET(request: Request) {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    const schoolId = new URL(request.url).searchParams.get("schoolId");
    if (!isUuid(schoolId)) return NextResponse.json({ error: "schoolId must be a valid id." }, { status: 400 });
    return NextResponse.json(await listInvites(db, schoolId, PLATFORM_INVITABLE));
  } catch (err) {
    return serverError("GET /api/platform/invites", err);
  }
}

/** Body: { schoolId, email }: invite a school admin. Replies with the code, once. */
export async function POST(request: Request) {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    const body = await readJson(request);
    const input = body && typeof body === "object" ? { ...body, role: "school_admin" } : body;
    return reply(await createInvite(db, platform(auth), input), 201);
  } catch (err) {
    return serverError("POST /api/platform/invites", err);
  }
}

/** ?id=<invite id>&schoolId=<school id>. Unused invites only. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    const params = new URL(request.url).searchParams;
    const schoolId = params.get("schoolId");
    if (!isUuid(schoolId)) return NextResponse.json({ error: "schoolId must be a valid id." }, { status: 400 });
    return reply(await revokeInvite(db, platform(auth), params.get("id"), schoolId));
  } catch (err) {
    return serverError("DELETE /api/platform/invites", err);
  }
}

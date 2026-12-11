import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { serverError } from "@/lib/api/reply";
import { listSchools } from "@/lib/school/schools";

/** Every school on the platform, for the super-admin. (v1 called schools "tenants".) */
export async function GET() {
  try {
    const auth = await requirePlatformAdmin();
    if (!auth.ok) return auth.response;
    return NextResponse.json(await listSchools(db));
  } catch (err) {
    return serverError("GET /api/tenants", err);
  }
}

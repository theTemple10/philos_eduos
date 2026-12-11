import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readJson, serverError } from "@/lib/api/reply";
import { checkInvite } from "@/lib/school/invites";
import { ensureAuthUser } from "@/lib/supabase/admin";

/**
 * Public, for the join page. Body: { code, email }.
 *
 * If the code belongs to that email and is still usable, makes sure a
 * Supabase Auth user exists for it (public sign-up is off) and names the
 * school and role. The page then asks Supabase to email a sign-in code;
 * the invite itself is accepted by /api/auth/callback once they sign in.
 * Anything else is a 400 with a `problem`: invalid (also a wrong email),
 * used, expired or suspended.
 */
export async function POST(request: Request) {
  try {
    const body = (await readJson(request)) as { code?: unknown; email?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const result = await checkInvite(db, code, email);
    if (!result.ok) return NextResponse.json({ problem: result.problem }, { status: 400 });
    await ensureAuthUser(email);
    return NextResponse.json({ schoolName: result.schoolName, schoolSlug: result.schoolSlug, role: result.role });
  } catch (err) {
    return serverError("POST /api/invites/start", err);
  }
}

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { serverError } from "@/lib/api/reply";
import { accountProfile } from "@/lib/auth/sign-in";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in person: account, platform role, and their active school
 * and role (null if none). 401 when signed out; 403 with no app account.
 *
 * The v1 actions here (create your own school, redeem a code, change roles,
 * grant super-admin) are gone: schools come from the platform console
 * (/api/platform/schools), people from invites (/api/invites), and role
 * changes arrive with the school-admin tools (M2 step 4).
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "You must be signed in to do that." }, { status: 401 });
    const profile = await accountProfile(db, user.id);
    if (!profile) return NextResponse.json({ error: "Your account hasn't been set up. Ask your school for an invite." }, { status: 403 });
    return NextResponse.json(profile);
  } catch (err) {
    return serverError("GET /api/users", err);
  }
}

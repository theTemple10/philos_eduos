import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { checkSignIn } from "@/lib/auth/sign-in";
import { studentSignIn } from "@/lib/school/credentials";
import { studentSessionToken } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Student sign-in on a school's page (M2 step 6, #28).
 * Body: { school (slug), admissionNo, secret }.
 *
 * The app checks the password or PIN and counts wrong guesses
 * (src/lib/school/credentials.ts). Only then does it open the Supabase
 * session, from a one-time token that is never emailed. The same account
 * check as every other sign-in (src/lib/auth/sign-in.ts) follows.
 *
 * 200 { mustChange }, 401 wrong admission number or secret, 423 locked,
 * 403 login no longer active.
 */
export async function POST(request: Request) {
  try {
    const checked = await studentSignIn(db, await readJson(request));
    if (!checked.ok) return reply(checked);

    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: await studentSessionToken(checked.data.email),
      type: "magiclink",
    });
    if (error || !data.user) throw error ?? new Error("Supabase opened no session.");

    const check = await checkSignIn(db, data.user, { schoolSlug: checked.data.schoolSlug });
    if (check !== "ok") {
      await supabase.auth.signOut();
      return NextResponse.json({ error: "This login can't be used on this school's page." }, { status: 403 });
    }
    return NextResponse.json({ mustChange: checked.data.mustChange });
  } catch (err) {
    return serverError("POST /api/auth/student", err);
  }
}

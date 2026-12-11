import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { db } from "@/lib/db";
import { checkSignIn } from "@/lib/auth/sign-in";
import { acceptInvite } from "@/lib/school/invites";
import { createClient } from "@/lib/supabase/server";

function safeReturnPath(next: string | null, origin: string): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return "/dashboard";
  }

  try {
    const url = new URL(next, origin);
    if (url.origin !== origin) return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/dashboard";
  }
}

/**
 * Back to the page they signed in from, with the reason: the school's own
 * page (?school=), the join page (?invite=), or /auth.
 */
function authErrorRedirect(requestUrl: URL, error: string) {
  const school = requestUrl.searchParams.get("school");
  const page = school && /^[a-z0-9-]{2,48}$/.test(school)
    ? `/s/${school}`
    : requestUrl.searchParams.get("invite") ? "/join" : "/auth";
  const url = new URL(page, requestUrl.origin);
  url.searchParams.set("error", error);
  return NextResponse.redirect(url);
}

const EMAIL_OTP_TYPES: readonly EmailOtpType[] = [
  "email",
  "magiclink",
  "signup",
  "invite",
  "recovery",
  "email_change",
];

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && (EMAIL_OTP_TYPES as readonly string[]).includes(value);
}

/**
 * Completes sign-in. Three ways in:
 * - `?code=…` (PKCE, Supabase's default email template). Must be opened in
 *   the browser that requested the email, because it needs the verifier cookie.
 * - `?token_hash=…&type=…` (custom template). Works on any device.
 * - No token, already signed in: the sign-in page sends people here after
 *   they type the 6-digit code, so both paths get the same account check.
 * Supabase reports failures (e.g. an expired link) as `error_code`.
 *
 * Once there is a session:
 * - `?invite=<code>` (from the join page): the invite is accepted first, in
 *   one transaction (src/lib/school/invites.ts).
 * - The v2 account is checked (src/lib/auth/sign-in.ts). `?school=<slug>`
 *   (from /s/<slug>) also requires membership of that school.
 * Anyone refused is signed out again and sent to /auth with a message,
 * instead of to a dashboard that would refuse them.
 */
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  try {
    const { searchParams } = requestUrl;
    const next = safeReturnPath(searchParams.get("next"), requestUrl.origin);

    const supabaseErrorCode = searchParams.get("error_code");
    if (supabaseErrorCode) {
      console.warn("Auth callback received Supabase error", supabaseErrorCode);
      return authErrorRedirect(
        requestUrl,
        supabaseErrorCode === "otp_expired" ? "link_expired" : "auth_callback_failed",
      );
    }

    const code = searchParams.get("code");
    const tokenHash = searchParams.get("token_hash");
    const type = searchParams.get("type");
    const supabase = await createClient();

    if (code || tokenHash) {
      if (!code && !isEmailOtpType(type)) return authErrorRedirect(requestUrl, "auth_callback_failed");
      const { error } = code
        ? await supabase.auth.exchangeCodeForSession(code)
        : await supabase.auth.verifyOtp({ token_hash: tokenHash!, type: type as EmailOtpType });
      if (error) {
        console.warn("Auth callback verification failed", error.code ?? error.message);
        return authErrorRedirect(requestUrl, error.code === "otp_expired" ? "link_expired" : "auth_callback_failed");
      }
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return authErrorRedirect(requestUrl, "auth_callback_failed");

    const refuse = async (error: string) => {
      await supabase.auth.signOut();
      return authErrorRedirect(requestUrl, error);
    };

    const invite = searchParams.get("invite");
    if (invite) {
      const accepted = await acceptInvite(db, user, invite);
      if (!accepted.ok) return refuse(`invite_${accepted.problem}`);
    }

    const check = await checkSignIn(db, user, { schoolSlug: searchParams.get("school") });
    if (check !== "ok") return refuse(check);
    return NextResponse.redirect(new URL(next, requestUrl.origin));
  } catch (err) {
    console.error("GET /api/auth/callback", err);
    return authErrorRedirect(requestUrl, "auth_callback_failed");
  }
}

"use client";

/**
 * The email sign-in card behind /auth, /s/<slug> and /join (M2 step 3).
 *
 * Sign-in is invite-only: Supabase is asked never to create a user here
 * (`shouldCreateUser: false`). An invited person's Supabase user is created
 * by /api/invites/start on the join page, after their code is checked.
 *
 * Both ways of finishing (the emailed link, or typing its 6-digit code) end
 * at /api/auth/callback, which checks the account (and the school or
 * invite in `callbackParams`) before letting anyone into a dashboard.
 */
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { BrandLogo, BrandMark } from "@/components/BrandLogo";
import { createClient } from "@/lib/supabase/client";

/** Messages for the `error` codes set by /api/auth/callback. */
export const CALLBACK_ERROR_MESSAGES: Record<string, string> = {
  link_expired: "That sign-in link has expired or was already used. Enter your email to get a new one.",
  auth_callback_failed: "We couldn't complete sign-in from that link. Request a new one and open it in this browser.",
  no_account:
    "There's no Philos EduOS account for that email. Schools invite their staff, parents and students: ask your school to send you an invite.",
  no_school: "Your account isn't linked to an active school right now. Please contact your school.",
  wrong_school: "Your account belongs to a different school. Sign in on your own school's page, or on the main sign-in page.",
  invite_invalid: "That invite code doesn't match this email address. Check both, or ask your school for a new invite.",
  invite_used: "That invite has already been used. If it was you, just sign in with your email.",
  invite_expired: "That invite has expired. Ask your school to send a new one.",
  invite_suspended: "That school's account is suspended, so its invites can't be used right now.",
  invite_taken:
    "Your account already has an active role at a school, so this invite can't be added. Ask that school to end it first.",
};

export function callbackErrorMessage(code: string | null): string | null {
  return code ? (CALLBACK_ERROR_MESSAGES[code] ?? CALLBACK_ERROR_MESSAGES.auth_callback_failed) : null;
}

/** A same-site path to return to after signing in, or the fallback. */
export function safeReturnTo(returnTo: string | null, fallback = "/dashboard"): string {
  return returnTo?.startsWith("/") && !returnTo.startsWith("//") && !returnTo.startsWith("/\\") ? returnTo : fallback;
}

/** The callback URL that finishes sign-in, then forwards to `redirect`. */
export function completeSignInUrl(redirect: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams({ next: redirect, ...params });
  return `/api/auth/callback?${query.toString()}`;
}

function describeSendError(error: unknown): string {
  const e = error as { message?: string; code?: string } | null;
  const message = e?.message ?? "";
  if (e?.code === "otp_disabled" || /signups? not allowed/i.test(message)) {
    return "There's no account for that email yet. If your school gave you an invite code, use “Join with an invite” below.";
  }
  if (/rate limit/i.test(message)) {
    return "Too many sign-in emails were requested. Please wait a few minutes and try again.";
  }
  return message || "We couldn't send your sign-in email. Please try again.";
}

type Props = {
  title: string;
  description: ReactNode;
  /** Where to go once signed in. */
  redirect: string;
  /** Extra query for the callback: `school` (a school's page) or `invite` (the join page). */
  callbackParams?: Record<string, string>;
  initialError?: string | null;
  defaultEmail?: string;
  /** Fields shown above the email (the join page's invite code). */
  extraFields?: ReactNode;
  /**
   * Runs before the email is sent. Return an error to stop, and optionally
   * extra callback params (the join page adds the checked invite code).
   */
  prepare?: (email: string, form: FormData) => Promise<{ error?: string; params?: Record<string, string> }>;
  /** Links under the card (e.g. "Join with an invite"). */
  footer?: ReactNode;
  /** If a session already exists, finish through the callback straight away. */
  autoForward?: boolean;
};

export function SignInCard({
  title,
  description,
  redirect,
  callbackParams = {},
  initialError = null,
  defaultEmail,
  extraFields,
  prepare,
  footer,
  autoForward = true,
}: Props) {
  const supabase = createClient();
  const [step, setStep] = useState<{ email: string; params: Record<string, string> } | null>(null);
  const [otp, setOtp] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const paramsKey = JSON.stringify(callbackParams);

  useEffect(() => {
    // Already signed in: go through the account check. Not after a refusal,
    // so a session that failed to clear can't bounce back and forth.
    if (!autoForward || initialError) return;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) window.location.assign(completeSignInUrl(redirect, JSON.parse(paramsKey)));
    });
  }, [supabase, redirect, paramsKey, autoForward, initialError]);

  const handleEmailSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      const form = new FormData(event.currentTarget);
      const email = String(form.get("email") ?? "").trim();
      let params = callbackParams;
      if (prepare) {
        const prepared = await prepare(email, form);
        if (prepared.error) {
          setError(prepared.error);
          setIsLoading(false);
          return;
        }
        params = { ...params, ...prepared.params };
      }
      // The default Supabase email contains a link (not a code). Point that
      // link at our callback on *this* deployment, carrying the return path,
      // so it works without editing email templates (which needs custom SMTP).
      const callbackUrl = new URL(completeSignInUrl(redirect, params), window.location.origin);
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: callbackUrl.toString(), shouldCreateUser: false },
      });
      if (otpError) throw otpError;
      setStep({ email, params });
    } catch (err) {
      console.error("Email sign-in error:", err);
      setError(describeSendError(err));
    }
    setIsLoading(false);
  };

  const handleOtpSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!step) return;
    setIsLoading(true);
    setError(null);
    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({ email: step.email, token: otp, type: "email" });
      if (verifyError) throw verifyError;
      window.location.assign(completeSignInUrl(redirect, step.params));
    } catch (err) {
      console.error("OTP verification error:", err);
      setError("The verification code you entered is incorrect.");
      setIsLoading(false);
      setOtp("");
    }
  };

  return (
    <SignInFrame footer={footer}>
          {!step ? (
            <>
              <CardHeader className="text-center pt-8 pb-4">
                <div className="flex justify-center mb-4">
                  <BrandMark className="h-14 w-14" />
                </div>
                <CardTitle className="text-2xl font-bold text-slate-900 tracking-tight">{title}</CardTitle>
                <CardDescription className="text-slate-500 mt-1 font-medium">{description}</CardDescription>
              </CardHeader>
              <form onSubmit={handleEmailSubmit}>
                <CardContent className="px-8 pb-8 space-y-3">
                  {extraFields}
                  <div className="relative flex items-center gap-2">
                    <div className="relative flex-1">
                      <Mail className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <Input
                        name="email"
                        aria-label="Email address"
                        placeholder="name@school.edu"
                        type="email"
                        defaultValue={defaultEmail}
                        className="pl-9 border-slate-200 focus:border-blue-500 focus:ring-blue-500 bg-slate-50/50"
                        disabled={isLoading}
                        required
                      />
                    </div>
                    <Button
                      type="submit"
                      size="icon"
                      aria-label="Send sign-in email"
                      disabled={isLoading}
                      className="bg-slate-900 hover:bg-slate-800 text-white shrink-0 rounded-xl"
                    >
                      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                    </Button>
                  </div>
                  {error && (
                    <p role="alert" className="text-sm text-red-500 font-medium">
                      {error}
                    </p>
                  )}
                </CardContent>
              </form>
            </>
          ) : (
            <>
              <CardHeader className="text-center pt-8 pb-4">
                <div className="flex justify-center mb-4">
                  <div className="bg-slate-50 text-slate-700 p-3 rounded-2xl border border-slate-100">
                    <Mail className="w-8 h-8" />
                  </div>
                </div>
                <CardTitle className="text-2xl font-bold text-slate-900 tracking-tight">Check Your Email</CardTitle>
                <CardDescription className="text-slate-500 mt-1 font-medium">
                  We&apos;ve sent a sign-in link to
                  <br />
                  <span className="font-semibold text-slate-900">{step.email}</span>
                </CardDescription>
                <p className="text-sm text-slate-500 mt-3">
                  Open the link <span className="font-semibold text-slate-700">in this browser</span> to continue. If
                  your email shows a 6-digit code instead, enter it below.
                </p>
              </CardHeader>
              <form onSubmit={handleOtpSubmit}>
                <CardContent className="px-8 pb-4">
                  <div className="flex justify-center">
                    <InputOTP
                      value={otp}
                      onChange={setOtp}
                      maxLength={6}
                      disabled={isLoading}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && otp.length === 6 && !isLoading) {
                          (e.target as HTMLElement).closest("form")?.requestSubmit();
                        }
                      }}
                    >
                      <InputOTPGroup>
                        {Array.from({ length: 6 }).map((_, index) => (
                          <InputOTPSlot key={index} index={index} className="border-slate-200 bg-slate-50/50" />
                        ))}
                      </InputOTPGroup>
                    </InputOTP>
                  </div>
                  {error && (
                    <p role="alert" className="mt-2 text-sm text-red-500 text-center font-medium">
                      {error}
                    </p>
                  )}
                </CardContent>
                <CardFooter className="flex-col gap-3 px-8 pb-8">
                  <Button
                    type="submit"
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xl shadow-lg shadow-slate-900/20"
                    disabled={isLoading || otp.length !== 6}
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Verifying...
                      </>
                    ) : (
                      <>
                        Verify & Continue
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setStep(null);
                      setError(null);
                    }}
                    disabled={isLoading}
                    className="w-full text-slate-500 hover:text-slate-900 font-medium"
                  >
                    Use a different email
                  </Button>
                </CardFooter>
              </form>
            </>
          )}
    </SignInFrame>
  );
}

/** The page around a sign-in card: the brand bar, the card, and links under it. */
export function SignInFrame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50/50">
      <nav className="bg-white/80 backdrop-blur-md border-b border-slate-100/50 px-6 py-4">
        <div className="max-w-7xl mx-auto">
          <Link href="/" aria-label="Philos EduOS home" className="inline-block">
            <BrandLogo size="md" />
          </Link>
        </div>
      </nav>

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-12 gap-6">
        <Card className="w-full max-w-md border-slate-200/60 shadow-2xl shadow-slate-200/50 bg-white/90 backdrop-blur-xl">
          {children}
          <div className="py-4 px-6 text-[11px] font-semibold tracking-wide uppercase text-center text-slate-400 bg-slate-50/50 border-t border-slate-100 rounded-b-lg">
            Secure Access Powered by Philos EduOS
          </div>
        </Card>
        {footer && <div className="text-sm text-slate-500 font-medium text-center">{footer}</div>}
      </div>
    </div>
  );
}

"use client";

/**
 * /join?code=…: accept an invite (M2 step 3). The person enters the code
 * their school gave them and the invited email; /api/invites/start checks
 * the pair and sets up their sign-in, then the usual email code or link
 * finishes it and the callback accepts the invite.
 */
import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KeyRound } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SignInCard, callbackErrorMessage } from "@/components/auth/SignInCard";

const PROBLEMS: Record<string, string> = {
  invalid: "That invite code doesn't match this email address. Check both, or ask your school for a new invite.",
  used: "That invite has already been used. If it was you, sign in from the main sign-in page.",
  expired: "That invite has expired. Ask your school to send a new one.",
  suspended: "That school's account is suspended, so its invites can't be used right now.",
};

async function startInvite(email: string, form: FormData) {
  const code = String(form.get("code") ?? "").trim();
  if (!code) return { error: "Enter the invite code your school gave you." };
  const res = await fetch("/api/invites/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, email }),
  });
  const body = (await res.json().catch(() => ({}))) as { problem?: string; error?: string };
  if (!res.ok) return { error: (body.problem && PROBLEMS[body.problem]) || body.error || "We couldn't check that invite. Please try again." };
  return { params: { invite: code } };
}

function Join() {
  const searchParams = useSearchParams();
  return (
    <SignInCard
      title="Join your school"
      description="Enter your invite code and the email it was sent for. We'll email you a sign-in link."
      redirect="/dashboard"
      initialError={callbackErrorMessage(searchParams.get("error"))}
      defaultEmail={searchParams.get("email") ?? undefined}
      autoForward={false}
      prepare={startInvite}
      extraFields={
        <div className="relative">
          <KeyRound className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <Input
            name="code"
            aria-label="Invite code"
            placeholder="Invite code, e.g. K7QX-M3PA-TZ"
            defaultValue={searchParams.get("code") ?? undefined}
            autoComplete="off"
            spellCheck={false}
            className="pl-9 font-mono uppercase tracking-wider border-slate-200 focus:border-blue-500 focus:ring-blue-500 bg-slate-50/50"
            required
          />
        </div>
      }
      footer={
        <>
          Already joined?{" "}
          <Link href="/auth" className="font-semibold text-slate-900 hover:text-blue-600">
            Sign in
          </Link>
        </>
      }
    />
  );
}

export default function JoinPage() {
  return (
    <Suspense>
      <Join />
    </Suspense>
  );
}

"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SignInCard, callbackErrorMessage, safeReturnTo } from "@/components/auth/SignInCard";

function SignIn({ name, slug }: { name: string; slug: string }) {
  const searchParams = useSearchParams();
  return (
    <SignInCard
      title={name}
      description="Staff and parents: sign in with the email the school invited"
      redirect={safeReturnTo(searchParams.get("returnTo"))}
      callbackParams={{ school: slug }}
      initialError={callbackErrorMessage(searchParams.get("error"))}
      footer={
        <>
          Have an invite code?{" "}
          <Link href="/join" className="font-semibold text-slate-900 hover:text-blue-600">
            Join with an invite
          </Link>
        </>
      }
    />
  );
}

export function SchoolSignIn(props: { name: string; slug: string }) {
  return (
    <Suspense>
      <SignIn {...props} />
    </Suspense>
  );
}

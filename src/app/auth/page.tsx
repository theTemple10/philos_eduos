"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SignInCard, callbackErrorMessage, safeReturnTo } from "@/components/auth/SignInCard";

function Auth() {
  const searchParams = useSearchParams();
  return (
    <SignInCard
      title="Welcome to Philos EduOS"
      description="Sign in with the email your school invited"
      redirect={safeReturnTo(searchParams.get("returnTo"))}
      initialError={callbackErrorMessage(searchParams.get("error"))}
      footer={
        <>
          New here with an invite code?{" "}
          <Link href="/join" className="font-semibold text-slate-900 hover:text-blue-600">
            Join with an invite
          </Link>
        </>
      }
    />
  );
}

export default function AuthPage() {
  return (
    <Suspense>
      <Auth />
    </Suspense>
  );
}

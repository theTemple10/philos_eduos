"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { SignInCard, callbackErrorMessage, safeReturnTo } from "@/components/auth/SignInCard";
import { StudentSignIn } from "./StudentSignIn";

const switchLink = "font-semibold text-slate-900 hover:text-blue-600";

function SignIn({ name, slug }: { name: string; slug: string }) {
  const searchParams = useSearchParams();
  const [student, setStudent] = useState(searchParams.get("as") === "student");
  const redirect = safeReturnTo(searchParams.get("returnTo"));

  if (student) {
    return (
      <StudentSignIn
        name={name}
        slug={slug}
        redirect={redirect}
        footer={
          <button type="button" className={switchLink} onClick={() => setStudent(false)}>
            Staff or parent? Sign in with your email
          </button>
        }
      />
    );
  }

  return (
    <SignInCard
      title={name}
      description="Staff and parents: sign in with the email the school invited"
      redirect={redirect}
      callbackParams={{ school: slug }}
      initialError={callbackErrorMessage(searchParams.get("error"))}
      footer={
        <div className="space-y-2">
          <p>
            Student?{" "}
            <button type="button" className={switchLink} onClick={() => setStudent(true)}>
              Sign in with your admission number
            </button>
          </p>
          <p>
            Have an invite code?{" "}
            <Link href="/join" className={switchLink}>
              Join with an invite
            </Link>
          </p>
        </div>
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

"use client";

/**
 * Students sign in with their admission number and the password or PIN the
 * school gave them (M2 step 6, #28). No email is involved. The check, the
 * lockout and the session happen in POST /api/auth/student.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, GraduationCap, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SignInFrame } from "@/components/auth/SignInCard";
import { apiPost } from "@/lib/api/client";

export function StudentSignIn({ name, slug, redirect, footer }: { name: string; slug: string; redirect: string; footer: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const { mustChange } = await apiPost<{ mustChange: boolean }>("/api/auth/student", {
        school: slug,
        admissionNo: String(form.get("admissionNo") ?? "").trim(),
        secret: String(form.get("secret") ?? ""),
      });
      // The dashboard asks for a new password or PIN first when one was just issued.
      window.location.assign(mustChange ? "/dashboard" : redirect);
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn't sign you in. Please try again.");
      setBusy(false);
    }
  };

  return (
    <SignInFrame footer={footer}>
      <CardHeader className="text-center pt-8 pb-4">
        <div className="flex justify-center mb-4">
          <div className="bg-slate-50 text-slate-700 p-3 rounded-2xl border border-slate-100">
            <GraduationCap className="w-8 h-8" />
          </div>
        </div>
        <CardTitle className="text-2xl font-bold text-slate-900 tracking-tight">{name}</CardTitle>
        <CardDescription className="text-slate-500 mt-1 font-medium">
          Students: sign in with your admission number and the password or PIN your school gave you
        </CardDescription>
      </CardHeader>
      <form onSubmit={submit}>
        <CardContent className="px-8 pb-8 space-y-3">
          <Input
            name="admissionNo"
            aria-label="Admission number"
            placeholder="Admission number"
            autoComplete="username"
            autoCapitalize="characters"
            className="border-slate-200 focus:border-blue-500 focus:ring-blue-500 bg-slate-50/50"
            disabled={busy}
            required
          />
          <div className="flex items-center gap-2">
            <Input
              name="secret"
              type="password"
              aria-label="Password or PIN"
              placeholder="Password or PIN"
              autoComplete="current-password"
              className="border-slate-200 focus:border-blue-500 focus:ring-blue-500 bg-slate-50/50"
              disabled={busy}
              required
            />
            <Button type="submit" size="icon" aria-label="Sign in" disabled={busy} className="bg-slate-900 hover:bg-slate-800 text-white shrink-0 rounded-xl">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-500 font-medium">
              {error}
            </p>
          )}
          <p className="text-xs text-slate-500">Forgotten it? Ask your class teacher or the school office for a new one.</p>
        </CardContent>
      </form>
    </SignInFrame>
  );
}

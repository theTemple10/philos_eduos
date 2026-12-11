"use client";

/**
 * A student replaces their password or PIN (M2 step 6, #28): required
 * right after the school issues one, and available any time after.
 * The rules are checked again by PUT /api/credentials.
 */
import { useState, type FormEvent } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiPut } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorText, Field } from "@/components/school-admin/kit";

export function ChangeSecretForm({ kind, onChanged }: { kind: "password" | "pin"; onChanged: () => void }) {
  const what = kind === "pin" ? "PIN" : "password";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const next = String(data.get("next") ?? "");
    if (next !== String(data.get("again") ?? "")) return setProblem(`The two new ${what}s don't match.`);
    setBusy(true);
    setProblem(null);
    try {
      await apiPut("/api/credentials", { current: String(data.get("current") ?? ""), next });
      toast.success(`Your new ${what} is saved.`);
      form.reset();
      onChanged();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const pin = kind === "pin";
  const inputProps = {
    type: "password",
    required: true,
    disabled: busy,
    className: "border-slate-200/60 bg-slate-50/50",
    ...(pin ? { inputMode: "numeric" as const, pattern: "\\d{6}", maxLength: 6 } : { minLength: 8, maxLength: 72 }),
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={`Your ${what} now`}>
        <Input name="current" autoComplete="current-password" {...inputProps} />
      </Field>
      <Field label={`New ${what}`} hint={pin ? "6 digits. Not 123456 or one digit repeated." : "At least 8 characters. Not your admission number."}>
        <Input name="next" autoComplete="new-password" {...inputProps} />
      </Field>
      <Field label={`New ${what} again`}>
        <Input name="again" autoComplete="new-password" {...inputProps} />
      </Field>
      <ErrorText>{problem}</ErrorText>
      <Button type="submit" disabled={busy} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Save new {what}
      </Button>
    </form>
  );
}

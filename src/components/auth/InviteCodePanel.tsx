"use client";

/** The one time an invite code is visible (M2 step 3): the code and a ready-made join link. */
import { CheckCircle2, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export type NewInvite = { email: string; code: string; expiresAt: string };

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function joinLink(code: string, email: string): string {
  const url = new URL("/join", window.location.origin);
  url.searchParams.set("code", code);
  url.searchParams.set("email", email);
  return url.toString();
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.");
  }
}

export function InviteCodePanel({ invite, onDone }: { invite: NewInvite; onDone?: () => void }) {
  const link = joinLink(invite.code, invite.email);
  return (
    <div className="rounded-xl border border-green-100 bg-green-50/60 p-4 space-y-3">
      <p className="text-sm font-semibold text-green-800 flex items-center gap-2">
        <CheckCircle2 className="w-4 h-4 text-green-600" /> Invite ready for {invite.email}
      </p>
      <p className="text-xs text-green-900/80">
        Send them the link, or the code to enter at /join. It&apos;s shown only now and works until{" "}
        {formatDate(invite.expiresAt)}. Inviting the same email again replaces it.
      </p>
      <div className="flex items-center gap-2">
        <code className="text-base font-bold text-slate-800 bg-white border border-green-200 rounded-lg px-3 py-1.5 font-mono tracking-wider">
          {invite.code}
        </code>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => copy(invite.code, "Code")}>
          <Copy className="w-3.5 h-3.5" /> Code
        </Button>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => copy(link, "Link")}>
          <Copy className="w-3.5 h-3.5" /> Link
        </Button>
      </div>
      {onDone && (
        <Button variant="ghost" size="sm" onClick={onDone}>
          Invite someone else
        </Button>
      )}
    </div>
  );
}

"use client";

/**
 * Student logins (M2 step 6, #28): admission number plus a password
 * (secondary) or 6-digit PIN (primary).
 * - `canIssue` (admin, registrar): give a login, or reset a forgotten one.
 *   The new secret is shown once, here and on printable slips, and the
 *   student must change it the first time they sign in.
 * - Everyone who opens this screen can unlock a login locked by wrong
 *   guesses: the registrar for any student, a teacher for their own classes
 *   (the API decides who is listed).
 */
import { useState } from "react";
import { KeyRound, Loader2, Lock, Printer, Unlock, Users } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import { apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Badge, ErrorText, Loading, Panel, SectionHeader, Select, Table, attempt, type ClassRow } from "./kit";

type Kind = "password" | "pin";

type LoginRow = {
  studentId: string;
  admissionNo: string;
  name: string;
  classId: string | null;
  className: string | null;
  hasLogin: boolean;
  kind: Kind | null;
  mustChange: boolean | null;
  failedAttempts: number | null;
  locked: boolean;
  lockedUntil: string | null;
};

type Issued = { studentId: string; admissionNo: string; name: string; kind: Kind; secret: string; reset: boolean };

const KIND_LABELS: Record<Kind, string> = { password: "Password", pin: "PIN" };
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export default function StudentLoginsSection({ canIssue }: { canIssue: boolean }) {
  const { user } = useAuth();
  const [classId, setClassId] = useState("");
  const [kind, setKind] = useState<Kind>("password");
  const { data: classes } = useApi<ClassRow[]>("/api/classes");
  const { data: logins, isLoading, error, refetch } = useApi<LoginRow[]>("/api/credentials", classId ? { classId } : undefined);
  const [slips, setSlips] = useState<Issued[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const issue = async (row: LoginRow, as: Kind) => {
    if (row.hasLogin && row.kind && !window.confirm(`Give ${row.name} a new ${KIND_LABELS[as].toLowerCase()}? Their current ${KIND_LABELS[row.kind].toLowerCase()} will stop working.`)) return;
    setBusy(row.studentId);
    try {
      const issued = await apiPost<Issued>("/api/credentials", { studentId: row.studentId, kind: as });
      setSlips((s) => [issued, ...s.filter((x) => x.studentId !== row.studentId)]);
      toast.success(`New ${KIND_LABELS[as].toLowerCase()} for ${row.name}`);
      refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const issueAll = async () => {
    const waiting = (logins ?? []).filter((r) => !r.kind);
    if (waiting.length === 0) return;
    if (!window.confirm(`Give ${waiting.length} student${waiting.length === 1 ? "" : "s"} a ${KIND_LABELS[kind].toLowerCase()} each?`)) return;
    setBusy("all");
    const done: Issued[] = [];
    let failed = 0;
    for (const row of waiting) {
      try {
        done.push(await apiPost<Issued>("/api/credentials", { studentId: row.studentId, kind }));
      } catch {
        failed += 1;
      }
    }
    setSlips((s) => [...done, ...s.filter((x) => !done.some((d) => d.studentId === x.studentId))]);
    if (done.length) toast.success(`${done.length} login${done.length === 1 ? "" : "s"} ready to hand out`);
    if (failed) toast.error(`${failed} couldn't be given a login. Try them one by one.`);
    refetch();
    setBusy(null);
  };

  const unlock = async (row: LoginRow) => {
    setBusy(row.studentId);
    await attempt(() => apiPatch("/api/credentials", { studentId: row.studentId }), `${row.name} can sign in again`, refetch);
    setBusy(null);
  };

  const withoutLogin = (logins ?? []).filter((r) => !r.kind).length;

  return (
    <div>
      <SectionHeader
        title="Student logins"
        intro={
          canIssue
            ? "Students sign in on your school's page with their admission number and a password (secondary) or 6-digit PIN (primary). They choose their own the first time."
            : "If one of your students is locked out after too many wrong tries, unlock them here. For a forgotten password or PIN, send them to the school office."
        }
      />

      {slips.length > 0 && (
        <Panel className="mb-6 border-amber-200">
          <CardContent className="p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-800">New logins to hand out</h3>
                <p className="text-sm text-slate-500 font-medium">Shown only now. Print the slips or write them down before leaving this page.</p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="gap-2 rounded-xl font-semibold" onClick={() => printSlips(slips, user?.schoolName ?? "Your school", user?.schoolSlug ?? "")}>
                  <Printer className="w-4 h-4" /> Print slips
                </Button>
                <Button variant="ghost" className="rounded-xl font-semibold" onClick={() => setSlips([])}>
                  Done
                </Button>
              </div>
            </div>
            <Table head={["Student", "Admission no.", "Login"]}>
              {slips.map((s) => (
                <tr key={s.studentId} className="border-b border-slate-50 last:border-0">
                  <td className="p-4 pl-6 text-sm font-bold text-slate-800">{s.name}</td>
                  <td className="p-4 text-sm font-medium text-slate-600">{s.admissionNo}</td>
                  <td className="p-4 pr-6">
                    <span className="text-xs text-slate-500 font-semibold mr-2">{KIND_LABELS[s.kind]}</span>
                    <code className="text-base font-bold tracking-wider bg-slate-100 rounded-lg px-2 py-1">{s.secret}</code>
                  </td>
                </tr>
              ))}
            </Table>
          </CardContent>
        </Panel>
      )}

      <div className="flex flex-wrap items-end gap-3 mb-4">
        <label className="block min-w-[14rem]">
          <span className="text-sm font-bold text-slate-700 block mb-2">Class</span>
          <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">{canIssue ? "All students" : "All my classes"}</option>
            {classes?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        {canIssue && (
          <>
            <label className="block min-w-[10rem]">
              <span className="text-sm font-bold text-slate-700 block mb-2">New logins use</span>
              <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                <option value="password">Password (secondary)</option>
                <option value="pin">6-digit PIN (primary)</option>
              </Select>
            </label>
            <Button onClick={issueAll} disabled={busy !== null || withoutLogin === 0} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {busy === "all" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
              Give logins to {withoutLogin} without one
            </Button>
          </>
        )}
      </div>

      {isLoading && !logins && <Loading what="student logins" />}
      <ErrorText>{error}</ErrorText>
      <Panel>
        <Table head={["Student", "Class", "Login", "State", ""]} empty={logins?.length === 0 ? "No students here." : undefined}>
          {logins?.map((r) => (
            <tr key={r.studentId} className="border-b border-slate-50 last:border-0">
              <td className="p-4 pl-6">
                <p className="text-sm font-bold text-slate-800">{r.name}</p>
                <p className="text-xs text-slate-500 font-medium">{r.admissionNo}</p>
              </td>
              <td className="p-4 text-sm font-medium text-slate-600">{r.className ?? "Not enrolled"}</td>
              <td className="p-4">{r.kind ? <Badge tone="blue">{KIND_LABELS[r.kind]}</Badge> : <Badge>None yet</Badge>}</td>
              <td className="p-4">
                <LoginState row={r} />
              </td>
              <td className="p-4 pr-6">
                <div className="flex justify-end gap-2">
                  {r.kind && (r.locked || (r.failedAttempts ?? 0) > 0) && (
                    <Button size="sm" variant="outline" disabled={busy !== null} className="gap-1.5 rounded-xl font-semibold" onClick={() => unlock(r)}>
                      <Unlock className="w-3.5 h-3.5" /> {r.locked ? "Unlock" : "Clear tries"}
                    </Button>
                  )}
                  {canIssue && (
                    <Button size="sm" variant="outline" disabled={busy !== null} className="gap-1.5 rounded-xl font-semibold" onClick={() => issue(r, r.kind ?? kind)}>
                      {busy === r.studentId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                      {r.kind ? `New ${KIND_LABELS[r.kind].toLowerCase()}` : `Give ${KIND_LABELS[kind].toLowerCase()}`}
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

function LoginState({ row }: { row: LoginRow }) {
  if (!row.kind) return <span className="text-sm text-slate-400 font-medium">—</span>;
  if (row.locked) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Lock className="w-3.5 h-3.5 text-red-600" />
        <Badge tone="red">Locked{row.lockedUntil ? ` until ${time(row.lockedUntil)}` : ""}</Badge>
      </span>
    );
  }
  if (row.mustChange) return <Badge tone="amber">Not used yet</Badge>;
  if ((row.failedAttempts ?? 0) > 0) return <Badge tone="amber">{row.failedAttempts} wrong {row.failedAttempts === 1 ? "try" : "tries"}</Badge>;
  return <Badge tone="green">In use</Badge>;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** One slip per student, cut and handed over; opened in a new window to print. */
function printSlips(slips: Issued[], school: string, slug: string) {
  const page = `${window.location.origin}/s/${slug}?as=student`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Student logins</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 16px; }
  .slip { border: 1px dashed #888; padding: 12px 16px; margin-bottom: 12px; break-inside: avoid; }
  .school { font-weight: 700; font-size: 14px; }
  .name { font-size: 18px; font-weight: 700; margin: 6px 0; }
  .secret { font-family: ui-monospace, monospace; font-size: 20px; font-weight: 700; letter-spacing: 2px; }
  .note { font-size: 12px; color: #444; margin-top: 6px; }
</style></head><body>
${slips
  .map(
    (s) => `<div class="slip">
  <div class="school">${escape(school)}</div>
  <div class="name">${escape(s.name)}</div>
  <div>Admission number: <b>${escape(s.admissionNo)}</b></div>
  <div>${s.kind === "pin" ? "PIN" : "Password"}: <span class="secret">${escape(s.secret)}</span></div>
  <div class="note">Sign in at ${escape(page)}. You will be asked to choose your own ${s.kind === "pin" ? "PIN" : "password"}. Keep it secret.</div>
</div>`,
  )
  .join("\n")}
</body></html>`;
  const win = window.open("", "_blank", "width=800,height=900");
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  win.print();
}

"use client";

/**
 * Parents (/api/guardians): who is linked to which child. Parents join by
 * invite, already linked to the children named on it; here the registrar
 * links a sibling admitted later, sets the relationship, or removes a link
 * made in error.
 */
import { useMemo, useState } from "react";
import { Link2, Loader2, Pencil, UserPlus, X } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, Loading, Panel, SectionHeader, Select, attempt, studentName, type StudentRow } from "./kit";

type Child = { studentId: string; name: string; admissionNo: string; relationship: string | null };
type Parent = { userId: string; membershipId: string; name: string | null; email: string; status: "active" | "suspended"; children: Child[] };

export default function ParentsSection({ onInvite }: { onInvite?: () => void }) {
  const { data: parents, isLoading, error, refetch } = useApi<Parent[]>("/api/guardians");
  const { data: students } = useApi<StudentRow[]>("/api/students");
  const [search, setSearch] = useState("");

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return parents ?? [];
    return (parents ?? []).filter((p) =>
      [p.name ?? "", p.email, ...p.children.flatMap((c) => [c.name, c.admissionNo])].join(" ").toLowerCase().includes(q),
    );
  }, [parents, search]);

  return (
    <div>
      <SectionHeader
        title="Parents"
        intro="Parents join by invite and can see only the children linked to them. Link a brother or sister admitted later here, or remove a link made in error."
        action={
          onInvite && (
            <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={onInvite}>
              <UserPlus className="w-4 h-4" /> Invite a parent
            </Button>
          )
        }
      />
      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by parent, email, child or admission number" className="max-w-md bg-white mb-4" aria-label="Search parents" />
      {isLoading && !parents && <Loading what="parents" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      {parents && shown.length === 0 && (
        <Panel>
          <CardContent className="p-8 text-center text-slate-500 font-medium">
            {parents.length === 0 ? "No parents have joined yet. Invite a parent and they appear here once they accept." : "No parents match."}
          </CardContent>
        </Panel>
      )}
      <div className="space-y-3">
        {shown.map((p) => <ParentCard key={p.userId} parent={p} students={students ?? []} onChange={refetch} />)}
      </div>
    </div>
  );
}

function ParentCard({ parent, students, onChange }: { parent: Parent; students: StudentRow[]; onChange: () => unknown }) {
  const [linking, setLinking] = useState(false);
  const [studentId, setStudentId] = useState("");
  const [relationship, setRelationship] = useState("");
  const [busy, setBusy] = useState(false);
  const who = parent.name || parent.email;
  const linked = new Set(parent.children.map((c) => c.studentId));
  const options = students.filter((s) => !linked.has(s.id));

  const link = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const student = students.find((s) => s.id === studentId);
    const ok = await attempt(
      () => apiPost("/api/guardians", { parentUserId: parent.userId, studentId, relationship: relationship || null }),
      `${who} linked to ${student ? studentName(student) : "the student"}`,
      onChange,
    );
    setBusy(false);
    if (ok) { setLinking(false); setStudentId(""); setRelationship(""); }
  };

  const rename = (c: Child) => {
    const value = window.prompt(`How is ${who} related to ${c.name}? (e.g. Mother, Father, Guardian; leave empty to clear)`, c.relationship ?? "");
    if (value === null) return;
    attempt(() => apiPatch("/api/guardians", { parentUserId: parent.userId, studentId: c.studentId, relationship: value.trim() || null }), "Relationship updated", onChange);
  };

  const unlink = (c: Child) =>
    window.confirm(`Remove the link between ${who} and ${c.name}? ${who} will no longer see ${c.name}'s records.`) &&
    attempt(() => apiDelete("/api/guardians", { parentUserId: parent.userId, studentId: c.studentId }), "Link removed", onChange);

  return (
    <Panel>
      <CardContent className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-slate-800">
              {who} {parent.status === "suspended" && <Badge tone="amber">suspended</Badge>}
            </p>
            {parent.name && <p className="text-xs text-slate-500 font-medium">{parent.email}</p>}
          </div>
          {!linking && (
            <Button variant="outline" size="sm" className="rounded-lg gap-1.5" onClick={() => setLinking(true)}>
              <Link2 className="w-3.5 h-3.5" /> Link a child
            </Button>
          )}
        </div>

        <div className="flex flex-wrap gap-2 mt-3">
          {parent.children.length === 0 && <span className="text-sm text-slate-500 font-medium">No children linked.</span>}
          {parent.children.map((c) => (
            <span key={c.studentId} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 pl-3 pr-1 py-1 text-sm">
              <span className="font-semibold text-slate-800">{c.name}</span>
              <span className="text-xs text-slate-500 font-mono">{c.admissionNo}</span>
              {c.relationship && <span className="text-xs text-slate-600">· {c.relationship}</span>}
              <button type="button" aria-label={`Edit relationship to ${c.name}`} className="p-1 rounded-full text-slate-400 hover:text-slate-900 hover:bg-slate-200" onClick={() => rename(c)}>
                <Pencil className="w-3 h-3" />
              </button>
              <button type="button" aria-label={`Unlink ${c.name}`} className="p-1 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50" onClick={() => unlink(c)}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>

        {linking && (
          <form onSubmit={link} className="mt-4 flex flex-wrap items-center gap-2">
            <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required className="max-w-sm" aria-label="Student to link">
              <option value="" disabled>Choose a student…</option>
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {studentName(s)} · {s.admissionNo}{s.className ? ` · ${s.className}` : ""}
                </option>
              ))}
            </Select>
            <Input value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Relationship (optional)" maxLength={40} className="max-w-[14rem]" aria-label="Relationship" />
            <Button type="submit" disabled={busy || !studentId} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Link
            </Button>
            <Button type="button" variant="ghost" onClick={() => setLinking(false)}>Cancel</Button>
          </form>
        )}
      </CardContent>
    </Panel>
  );
}

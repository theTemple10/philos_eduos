"use client";

/** The school's subjects (/api/subjects). Renaming keeps marks; deleting needs no marks. */
import { useState } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, ErrorText, Field, Loading, Panel, SectionHeader, Table, attempt } from "./kit";

type Subject = { id: string; name: string; code: string | null; assignments: number; hasMarks: boolean };

export default function SubjectsSection() {
  const { data: subjects, isLoading, error, refetch } = useApi<Subject[]>("/api/subjects");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      await apiPost("/api/subjects", { name, code: code || null });
      setName(""); setCode("");
      refetch();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't add the subject.");
    } finally {
      setSubmitting(false);
    }
  };

  const rename = (s: Subject) => {
    const next = window.prompt(`Rename ${s.name} to:`, s.name)?.trim();
    if (next && next !== s.name) attempt(() => apiPatch("/api/subjects", { id: s.id, name: next }), `Renamed to ${next}`, refetch);
  };

  return (
    <div>
      <SectionHeader title="Subjects" intro="The subjects your school teaches. Assign who teaches each one in Teaching." />
      <Panel className="mb-6">
        <CardContent className="p-6">
          <form onSubmit={add} className="grid gap-4 md:grid-cols-[2fr_1fr_auto] items-end">
            <Field label="Subject"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Basic Science" required maxLength={60} /></Field>
            <Field label="Short code (optional)"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. BSC" maxLength={12} /></Field>
            <Button type="submit" disabled={submitting} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add subject
            </Button>
          </form>
          <div className="mt-3"><ErrorText>{formError}</ErrorText></div>
        </CardContent>
      </Panel>
      {isLoading && !subjects && <Loading what="subjects" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table head={["Subject", "Code", "Taught in", ""]} empty={subjects && subjects.length === 0 ? "No subjects yet." : undefined}>
          {(subjects ?? []).map((s) => (
            <tr key={s.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
              <td className="p-4 pl-6 text-sm font-semibold text-slate-800">
                {s.name} {s.hasMarks && <Badge tone="blue">has marks</Badge>}
              </td>
              <td className="p-4 text-sm text-slate-500 font-medium">{s.code ?? "—"}</td>
              <td className="p-4 text-sm text-slate-700 font-medium">{s.assignments} class assignment{s.assignments === 1 ? "" : "s"}</td>
              <td className="p-4 pr-6">
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon" aria-label={`Rename ${s.name}`} className="text-slate-400 hover:text-slate-900 rounded-full" onClick={() => rename(s)}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${s.name}`}
                    disabled={s.hasMarks}
                    title={s.hasMarks ? "Subjects with marks can't be deleted" : undefined}
                    className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                    onClick={() => window.confirm(`Delete ${s.name}?${s.assignments ? ` Its ${s.assignments} teaching assignment(s) go with it.` : ""}`) && attempt(() => apiDelete("/api/subjects", { id: s.id }), `${s.name} deleted`, refetch)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

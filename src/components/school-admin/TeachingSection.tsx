"use client";

/**
 * Who teaches what (/api/assignments). An assignment gives a teacher a
 * class and subject: their marks, attendance, comments and materials reach
 * exactly those.
 */
import { useMemo, useState } from "react";
import { Loader2, Plus, UserPlus, X } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { ErrorText, Field, Loading, Panel, SectionHeader, Select, attempt } from "./kit";

type Assignment = { id: string; teacherId: string; teacherName: string; classId: string; className: string; subjectId: string; subjectName: string };
type Teacher = { id: string; name: string | null; email: string; formClasses: { id: string; name: string }[] };
type Option = { id: string; name: string };

export default function TeachingSection({ onInvite }: { onInvite: () => void }) {
  const { data: assignments, isLoading, error, refetch } = useApi<Assignment[]>("/api/assignments");
  const { data: teachers } = useApi<Teacher[]>("/api/teachers");
  const { data: classes } = useApi<Option[]>("/api/classes");
  const { data: subjects } = useApi<Option[]>("/api/subjects");
  const [teacherId, setTeacherId] = useState("");
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const byClass = useMemo(() => {
    const groups = new Map<string, Assignment[]>();
    for (const a of assignments ?? []) groups.set(a.className, [...(groups.get(a.className) ?? []), a]);
    return [...groups.entries()];
  }, [assignments]);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    try {
      await apiPost("/api/assignments", { teacherId, classId, subjectId });
      setSubjectId("");
      refetch();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't add that assignment.");
    } finally {
      setSubmitting(false);
    }
  };

  const missing = [
    !(teachers ?? []).length && "teachers (invite them)",
    !(classes ?? []).length && "classes",
    !(subjects ?? []).length && "subjects",
  ].filter(Boolean);

  return (
    <div>
      <SectionHeader
        title="Teaching"
        intro="Give each teacher their classes and subjects. A teacher only sees, marks and comments on the classes and subjects assigned here."
        action={
          <Button variant="outline" className="gap-2 font-semibold rounded-xl" onClick={onInvite}>
            <UserPlus className="w-4 h-4" /> Invite a teacher
          </Button>
        }
      />
      <Panel className="mb-6">
        <CardContent className="p-6">
          {teachers && classes && subjects && missing.length > 0 ? (
            <p className="text-sm text-slate-600 font-medium">Before assigning, add {missing.join(", ")}.</p>
          ) : (
            <form onSubmit={add} className="grid gap-4 md:grid-cols-[1fr_1fr_1fr_auto] items-end">
              <Field label="Teacher">
                <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required>
                  <option value="" disabled>Choose…</option>
                  {(teachers ?? []).map((t) => <option key={t.id} value={t.id}>{t.name || t.email}</option>)}
                </Select>
              </Field>
              <Field label="Class">
                <Select value={classId} onChange={(e) => setClassId(e.target.value)} required>
                  <option value="" disabled>Choose…</option>
                  {(classes ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Subject">
                <Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
                  <option value="" disabled>Choose…</option>
                  {(subjects ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>
              <Button type="submit" disabled={submitting} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Assign
              </Button>
            </form>
          )}
          <div className="mt-3"><ErrorText>{formError}</ErrorText></div>
        </CardContent>
      </Panel>
      {isLoading && !assignments && <Loading what="assignments" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      {assignments && assignments.length === 0 && <p className="text-sm text-slate-500 font-medium">No teaching assignments yet.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {byClass.map(([className, list]) => (
          <Panel key={className}>
            <CardContent className="p-5">
              <h3 className="text-base font-bold text-slate-800 mb-3">{className}</h3>
              <ul className="space-y-2">
                {list.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/50 px-3 py-2">
                    <span className="text-sm text-slate-700">
                      <span className="font-semibold">{a.subjectName}</span> · {a.teacherName}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${a.teacherName} from ${a.subjectName} in ${className}`}
                      className="h-7 w-7 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                      onClick={() => attempt(() => apiDelete("/api/assignments", { id: a.id }), "Assignment removed", refetch)}
                    >
                      <X className="w-4 h-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Panel>
        ))}
      </div>
    </div>
  );
}

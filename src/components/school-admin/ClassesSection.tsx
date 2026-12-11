"use client";

/** Classes (level + arm, e.g. "JSS 1" + "Gold"), their form teacher and capacity (/api/classes). */
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ErrorText, Field, Loading, Panel, SectionHeader, Select, Table, attempt } from "./kit";

type ClassRow = {
  id: string;
  level: string;
  arm: string;
  name: string;
  capacity: number | null;
  formTeacherId: string | null;
  formTeacherName: string | null;
  studentCount: number;
};
type Teacher = { id: string; name: string | null; email: string };

export default function ClassesSection() {
  const { data: classes, isLoading, error, refetch } = useApi<ClassRow[]>("/api/classes");
  const { data: teachers } = useApi<Teacher[]>("/api/teachers");
  const [showForm, setShowForm] = useState(false);
  const [level, setLevel] = useState("");
  const [arm, setArm] = useState("");
  const [capacity, setCapacity] = useState("");
  const [formTeacherId, setFormTeacherId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const preview = [level.trim(), arm.trim()].filter(Boolean).join(" ");

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    const cap = capacity.trim() ? Number(capacity) : null;
    if (cap !== null && (!Number.isInteger(cap) || cap < 1)) { setFormError("Capacity must be a whole number, or left empty."); return; }
    setSubmitting(true);
    setFormError(null);
    try {
      await apiPost("/api/classes", { level, arm: arm || null, capacity: cap, formTeacherId: formTeacherId || null });
      setLevel(""); setArm(""); setCapacity(""); setFormTeacherId(""); setShowForm(false);
      refetch();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't create the class.");
    } finally {
      setSubmitting(false);
    }
  };

  const teacherLabel = (t: Teacher) => t.name || t.email;

  return (
    <div>
      <SectionHeader
        title="Classes"
        intro="Each class is a level and an arm, like JSS 1 Gold. Students are placed in a class for each session; the form teacher looks after the class."
        action={
          <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}>
            <Plus className="w-4 h-4" /> Add class
          </Button>
        }
      />
      {showForm && (
        <Panel className="mb-6">
          <CardContent className="p-6">
            <form onSubmit={create} className="grid gap-4 md:grid-cols-4">
              <Field label="Level"><Input value={level} onChange={(e) => setLevel(e.target.value)} placeholder="e.g. JSS 1" required maxLength={40} /></Field>
              <Field label="Arm (optional)"><Input value={arm} onChange={(e) => setArm(e.target.value)} placeholder="e.g. Gold" maxLength={40} /></Field>
              <Field label="Capacity (optional)"><Input value={capacity} onChange={(e) => setCapacity(e.target.value)} inputMode="numeric" placeholder="e.g. 40" /></Field>
              <Field label="Form teacher (optional)">
                <Select value={formTeacherId} onChange={(e) => setFormTeacherId(e.target.value)}>
                  <option value="">None yet</option>
                  {(teachers ?? []).map((t) => <option key={t.id} value={t.id}>{teacherLabel(t)}</option>)}
                </Select>
              </Field>
              <div className="md:col-span-4 flex items-center gap-3">
                <Button type="submit" disabled={submitting} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create {preview || "class"}
                </Button>
                <ErrorText>{formError}</ErrorText>
              </div>
            </form>
          </CardContent>
        </Panel>
      )}
      {isLoading && !classes && <Loading what="classes" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table head={["Class", "Form teacher", "Students this session", "Capacity", ""]} empty={classes && classes.length === 0 ? "No classes yet. Add your first class to get started." : undefined}>
          {(classes ?? []).map((c) => (
            <tr key={c.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
              <td className="p-4 pl-6 text-sm font-semibold text-slate-800">{c.name}</td>
              <td className="p-4 min-w-[12rem]">
                <Select
                  aria-label={`Form teacher of ${c.name}`}
                  value={c.formTeacherId ?? ""}
                  onChange={(e) => attempt(() => apiPatch("/api/classes", { id: c.id, formTeacherId: e.target.value || null }), `Form teacher of ${c.name} updated`, refetch)}
                >
                  <option value="">None</option>
                  {(teachers ?? []).map((t) => <option key={t.id} value={t.id}>{teacherLabel(t)}</option>)}
                </Select>
              </td>
              <td className="p-4 text-sm font-medium text-slate-700">
                {c.studentCount}
                {c.capacity !== null && c.studentCount > c.capacity && <span className="ml-2 text-xs text-amber-700">over capacity</span>}
              </td>
              <td className="p-4 text-sm text-slate-500 font-medium">{c.capacity ?? "—"}</td>
              <td className="p-4 pr-6 text-right">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete ${c.name}`}
                  className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                  onClick={() => window.confirm(`Delete ${c.name}? Only possible while it has never had students, fees or materials.`) && attempt(() => apiDelete("/api/classes", { id: c.id }), `${c.name} deleted`, refetch)}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

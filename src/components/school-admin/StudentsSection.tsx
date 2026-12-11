"use client";

/**
 * Students (/api/students): admit, edit, move class, change status, delete
 * a record entered by mistake. For the school admin and the registrar.
 * A student's class is their enrolment in the current session.
 */
import { useMemo, useState } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Badge,
  Field,
  Loading,
  Panel,
  SectionHeader,
  Select,
  Table,
  attempt,
  classWithCount,
  formatDate,
  studentName,
  type ClassRow,
  type StudentRow,
} from "./kit";

const STATUS_TONE = { active: "green", graduated: "blue", withdrawn: "slate" } as const;
const NOT_ENROLLED = "__none__";

const darkButton = "bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl";

export default function StudentsSection({ onPromote }: { onPromote?: () => void }) {
  const { data: students, isLoading, error, refetch } = useApi<StudentRow[]>("/api/students");
  const { data: classes, refetch: refetchClasses } = useApi<ClassRow[]>("/api/classes");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");

  const refresh = () => Promise.all([refetch(), refetchClasses()]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (students ?? []).filter((s) => {
      if (statusFilter && s.status !== statusFilter) return false;
      if (classFilter === NOT_ENROLLED ? s.classId !== null : classFilter && s.classId !== classFilter) return false;
      return !q || `${studentName(s)} ${s.admissionNo}`.toLowerCase().includes(q);
    });
  }, [students, search, classFilter, statusFilter]);

  const unplaced = (students ?? []).filter((s) => s.status === "active" && !s.classId).length;

  return (
    <div>
      <SectionHeader
        title="Students"
        intro="Admit students and keep their records up to date. A student's class is their class for the current session."
        action={
          <Button className={`${darkButton} shadow-md`} onClick={() => setShowForm((v) => !v)}>
            <Plus className="w-4 h-4" /> Admit student
          </Button>
        }
      />

      {unplaced > 0 && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 flex items-center justify-between gap-4">
          <span>{unplaced} active {unplaced === 1 ? "student has" : "students have"} no class this session.</span>
          {onPromote && <Button variant="outline" size="sm" className="rounded-lg" onClick={onPromote}>Place them in classes</Button>}
        </div>
      )}

      {showForm && <AdmitForm classes={classes ?? []} onDone={() => { setShowForm(false); refresh(); }} />}

      <div className="flex flex-wrap gap-3 mb-4">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or admission number" className="max-w-xs bg-white" aria-label="Search students" />
        <Select value={classFilter} onChange={(e) => setClassFilter(e.target.value)} className="max-w-[14rem] bg-white" aria-label="Filter by class">
          <option value="">All classes</option>
          <option value={NOT_ENROLLED}>No class this session</option>
          {(classes ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="max-w-[10rem] bg-white" aria-label="Filter by status">
          <option value="active">Active</option>
          <option value="graduated">Graduated</option>
          <option value="withdrawn">Withdrawn</option>
          <option value="">Any status</option>
        </Select>
      </div>

      {isLoading && !students && <Loading what="students" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table
          head={["Student", "Admission no.", "Class", "Date of birth", "Status", ""]}
          empty={students && shown.length === 0 ? (students.length === 0 ? "No students yet. Admit your first student to get started." : "No students match.") : undefined}
        >
          {shown.map((s) =>
            editing === s.id ? (
              <tr key={s.id} className="border-b border-slate-50 bg-slate-50/60">
                <td colSpan={6} className="p-4 pl-6 pr-6">
                  <EditForm student={s} classes={classes ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />
                </td>
              </tr>
            ) : (
              <tr key={s.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                <td className="p-4 pl-6 text-sm font-semibold text-slate-800">{studentName(s)}</td>
                <td className="p-4 text-sm text-slate-500 font-medium font-mono">{s.admissionNo}</td>
                <td className="p-4 text-sm font-medium text-slate-700">{s.className ?? <Badge tone="amber">No class</Badge>}</td>
                <td className="p-4 text-sm text-slate-500 font-medium">{formatDate(s.dateOfBirth)}</td>
                <td className="p-4"><Badge tone={STATUS_TONE[s.status]}>{s.status}</Badge></td>
                <td className="p-4 pr-6 text-right whitespace-nowrap">
                  <Button variant="ghost" size="icon" aria-label={`Edit ${studentName(s)}`} className="text-slate-400 hover:text-slate-900 rounded-full" onClick={() => setEditing(s.id)}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${studentName(s)}`}
                    className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                    onClick={() =>
                      window.confirm(`Delete ${studentName(s)}'s record? Only for a record entered by mistake: students with scores, attendance or fees are withdrawn instead.`) &&
                      attempt(() => apiDelete("/api/students", { id: s.id }), `${studentName(s)} deleted`, refresh)
                    }
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </td>
              </tr>
            ),
          )}
        </Table>
      </Panel>
    </div>
  );
}

function AdmitForm({ classes, onDone }: { classes: ClassRow[]; onDone: () => void }) {
  const [form, setForm] = useState({ admissionNo: "", firstName: "", lastName: "", otherNames: "", dateOfBirth: "", classId: "" });
  const [submitting, setSubmitting] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    const ok = await attempt(
      () => apiPost("/api/students", { ...form, otherNames: form.otherNames || null, dateOfBirth: form.dateOfBirth || null }),
      `${form.firstName} ${form.lastName} admitted`,
    );
    setSubmitting(false);
    if (ok) onDone();
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
          <Field label="Admission number"><Input value={form.admissionNo} onChange={set("admissionNo")} required maxLength={40} placeholder="e.g. 2026/001" /></Field>
          <Field label="First name"><Input value={form.firstName} onChange={set("firstName")} required maxLength={60} /></Field>
          <Field label="Surname"><Input value={form.lastName} onChange={set("lastName")} required maxLength={60} /></Field>
          <Field label="Other names (optional)"><Input value={form.otherNames} onChange={set("otherNames")} maxLength={120} /></Field>
          <Field label="Date of birth (optional)"><Input type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} /></Field>
          <Field label="Class this session">
            <Select value={form.classId} onChange={set("classId")} required>
              <option value="" disabled>Choose a class…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{classWithCount(c)}</option>)}
            </Select>
          </Field>
          <div className="md:col-span-3">
            <Button type="submit" disabled={submitting} className={darkButton}>
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Admit
            </Button>
          </div>
        </form>
      </CardContent>
    </Panel>
  );
}

function EditForm({ student, classes, onClose, onSaved }: { student: StudentRow; classes: ClassRow[]; onClose: () => void; onSaved: () => void }) {
  const initial = {
    admissionNo: student.admissionNo,
    firstName: student.firstName,
    lastName: student.lastName,
    otherNames: student.otherNames ?? "",
    dateOfBirth: student.dateOfBirth ?? "",
    classId: student.classId ?? "",
    status: student.status as string,
  };
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const changes: Record<string, string | null> = {};
    for (const key of Object.keys(form) as (keyof typeof form)[]) {
      if (form[key] !== initial[key]) changes[key] = form[key] === "" ? null : form[key];
    }
    if (Object.keys(changes).length === 0) { onClose(); return; }
    setSaving(true);
    const ok = await attempt(() => apiPatch("/api/students", { id: student.id, ...changes }), `${form.firstName} ${form.lastName} updated`);
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <form onSubmit={save} className="grid gap-4 md:grid-cols-4">
      <Field label="Admission number"><Input value={form.admissionNo} onChange={set("admissionNo")} required maxLength={40} /></Field>
      <Field label="First name"><Input value={form.firstName} onChange={set("firstName")} required maxLength={60} /></Field>
      <Field label="Surname"><Input value={form.lastName} onChange={set("lastName")} required maxLength={60} /></Field>
      <Field label="Other names"><Input value={form.otherNames} onChange={set("otherNames")} maxLength={120} /></Field>
      <Field label="Date of birth"><Input type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} /></Field>
      <Field label="Class this session" hint={student.classId ? "Moving class keeps last session's record." : undefined}>
        <Select value={form.classId} onChange={set("classId")}>
          {!student.classId && <option value="">No class yet</option>}
          {classes.map((c) => <option key={c.id} value={c.id}>{classWithCount(c)}</option>)}
        </Select>
      </Field>
      <Field label="Status" hint={form.status !== "active" ? "Graduated and withdrawn students keep their records." : undefined}>
        <Select value={form.status} onChange={set("status")}>
          <option value="active">Active</option>
          <option value="graduated">Graduated</option>
          <option value="withdrawn">Withdrawn</option>
        </Select>
      </Field>
      <div className="flex items-end gap-2">
        <Button type="submit" disabled={saving} className={darkButton}>
          {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

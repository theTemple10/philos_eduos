"use client";

/**
 * The class register (/api/attendance): pick a class and a day, mark each
 * student, save the whole class at once. Form classes come first; a
 * teacher can also keep the register in classes they teach.
 */
import { useMemo, useState } from "react";
import { CheckCheck, Loader2, Save } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Loading, Panel, SectionHeader, Select, attempt } from "@/components/school-admin/kit";
import { todayLocal, useTeaching } from "./use-teaching";

type Row = { studentId: string; admissionNo: string; name: string; classId: string; className: string; status: Status | null };
type Status = "present" | "absent" | "late" | "excused";

const STATUSES: { key: Status; label: string; on: string }[] = [
  { key: "present", label: "Present", on: "bg-green-600 text-white border-green-600" },
  { key: "absent", label: "Absent", on: "bg-red-600 text-white border-red-600" },
  { key: "late", label: "Late", on: "bg-amber-500 text-white border-amber-500" },
  { key: "excused", label: "Excused", on: "bg-slate-600 text-white border-slate-600" },
];

export default function AttendanceSection({ initialClassId }: { initialClassId?: string }) {
  const { classes, isLoading } = useTeaching();
  const [today] = useState(todayLocal);
  const [date, setDate] = useState(today);
  const [choice, setChoice] = useState(initialClassId ?? "");
  const classId = choice || classes[0]?.id || "";
  const [version, setVersion] = useState(0);

  const query = classId && date ? { date, classId } : undefined;
  const reg = useApi<Row[]>(query ? "/api/attendance" : null, query);

  return (
    <div>
      <SectionHeader title="Attendance" intro="Take the register for a class. Parents can see a child's attendance the same day." />
      {isLoading && classes.length === 0 && <Loading what="your classes" />}
      {!isLoading && classes.length === 0 && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">You don&apos;t have a class yet. Ask your school admin to make you a form teacher or give you a subject.</CardContent></Panel>
      )}
      {classes.length > 0 && (
        <>
          <div className="flex flex-wrap gap-3 mb-6">
            <Select value={classId} onChange={(e) => setChoice(e.target.value)} className="max-w-xs bg-white" aria-label="Class">
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.form ? " (form class)" : ""}</option>)}
            </Select>
            <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="max-w-[11rem] bg-white" aria-label="Day" />
          </div>
          {reg.isLoading && !reg.data && <Loading what="the register" />}
          {reg.error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{reg.error}</p>}
          {reg.data && (
            <Register
              key={`${classId}:${date}:${version}`}
              rows={reg.data.filter((r) => r.classId === classId)}
              classId={classId}
              date={date}
              onSaved={async () => { await reg.refetch(); setVersion((v) => v + 1); }}
            />
          )}
        </>
      )}
    </div>
  );
}

function Register({ rows, classId, date, onSaved }: { rows: Row[]; classId: string; date: string; onSaved: () => Promise<void> }) {
  const initial = useMemo(() => Object.fromEntries(rows.map((r) => [r.studentId, r.status])), [rows]);
  const [marks, setMarks] = useState<Record<string, Status | null>>(initial);
  const [saving, setSaving] = useState(false);

  const changed = rows.filter((r) => marks[r.studentId] && marks[r.studentId] !== initial[r.studentId]);
  const unmarked = rows.filter((r) => !marks[r.studentId]).length;
  const counts = STATUSES.map((s) => ({ ...s, n: rows.filter((r) => marks[r.studentId] === s.key).length }));
  const taken = rows.length > 0 && rows.every((r) => initial[r.studentId]);

  const save = async () => {
    setSaving(true);
    const ok = await attempt(
      () => apiPost("/api/attendance", { date, classId, marks: changed.map((r) => ({ studentId: r.studentId, status: marks[r.studentId] })) }),
      "Register saved",
    );
    setSaving(false);
    if (ok) await onSaved();
  };

  if (rows.length === 0) {
    return <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">No students are in this class this session.</CardContent></Panel>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-4 text-sm font-medium text-slate-600">
        {taken && changed.length === 0 && <span className="font-bold text-green-700">Register taken.</span>}
        {counts.map((c) => <span key={c.key}>{c.label}: <b className="text-slate-800">{c.n}</b></span>)}
        {unmarked > 0 && <span>Not marked: <b className="text-slate-800">{unmarked}</b></span>}
        {unmarked > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="rounded-lg gap-1.5 ml-auto"
            onClick={() => setMarks(Object.fromEntries(rows.map((r) => [r.studentId, marks[r.studentId] ?? "present"])))}
          >
            <CheckCheck className="w-3.5 h-3.5" /> Mark the rest present
          </Button>
        )}
      </div>
      <Panel>
        <ul className="divide-y divide-slate-50">
          {rows.map((r) => (
            <li key={r.studentId} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3">
              <div>
                <p className="text-sm font-semibold text-slate-800">{r.name}</p>
                <p className="text-xs text-slate-500 font-mono">{r.admissionNo}</p>
              </div>
              <div role="radiogroup" aria-label={`Attendance for ${r.name}`} className="flex gap-1.5">
                {STATUSES.map((s) => {
                  const on = marks[r.studentId] === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setMarks({ ...marks, [r.studentId]: s.key })}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${on ? s.on : "border-slate-200 text-slate-600 hover:bg-slate-100"}`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </Panel>
      <div className="sticky bottom-4 mt-4 flex items-center gap-3">
        <Button onClick={save} disabled={saving || changed.length === 0} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save register{changed.length > 0 ? ` (${changed.length})` : ""}
        </Button>
        {changed.length > 0 && <Button variant="ghost" onClick={() => setMarks(initial)}>Undo changes</Button>}
      </div>
    </div>
  );
}

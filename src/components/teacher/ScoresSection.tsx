"use client";

/**
 * Score sheets (/api/grades): one class, one subject, one term, a column per
 * assessment component (CA1, CA2, Exam… as the school set them). Totals and
 * grades are worked out by the server once every component is in. A sheet
 * is read-only once the school admin releases the term's results.
 */
import { useMemo, useState } from "react";
import { Loader2, Lock, Save } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Badge, Loading, Panel, SectionHeader, Select, attempt } from "@/components/school-admin/kit";
import { useTeaching } from "./use-teaching";

type Sheet = {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  termId: string;
  termLabel: string;
  released: boolean;
  components: { key: string; label: string; max: number }[];
  students: {
    studentId: string;
    admissionNo: string;
    name: string;
    components: Record<string, number>;
    complete: boolean;
    total: number;
    grade: string | null;
    remark: string | null;
  }[];
};

export default function ScoresSection() {
  const { me, isLoading, terms, currentTerm } = useTeaching();
  const [pick, setPick] = useState("");
  const [termChoice, setTermChoice] = useState("");
  const [version, setVersion] = useState(0);
  const termId = termChoice || currentTerm?.id || "";
  const pair = pick || (me?.assignments[0] ? `${me.assignments[0].classId}:${me.assignments[0].subjectId}` : "");
  const [classId, subjectId] = pair ? pair.split(":") : ["", ""];

  const sheetQuery = classId && subjectId && termId ? { classId, subjectId, termId } : undefined;
  const sheet = useApi<Sheet>(sheetQuery ? "/api/grades" : null, sheetQuery);

  return (
    <div>
      <SectionHeader
        title="Score sheets"
        intro="Enter marks for each assessment. Totals and grades appear once every part is in. Marks lock when the school releases the term's results."
      />
      {isLoading && !me && <Loading what="your classes" />}
      {me && me.assignments.length === 0 && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">You haven&apos;t been given any subjects to teach yet. Ask your school admin.</CardContent></Panel>
      )}
      {me && me.assignments.length > 0 && (
        <>
          <div className="flex flex-wrap gap-3 mb-6">
            <Select value={pair} onChange={(e) => setPick(e.target.value)} className="max-w-xs bg-white" aria-label="Class and subject">
              {me.assignments.map((a) => (
                <option key={`${a.classId}:${a.subjectId}`} value={`${a.classId}:${a.subjectId}`}>{a.className} · {a.subjectName}</option>
              ))}
            </Select>
            <Select value={termId} onChange={(e) => setTermChoice(e.target.value)} className="max-w-xs bg-white" aria-label="Term">
              {terms.length === 0 && <option value="">No terms set up yet</option>}
              {terms.map((t) => <option key={t.id} value={t.id}>{t.label}{t.isCurrent ? " (current)" : ""}</option>)}
            </Select>
          </div>
          {sheet.isLoading && !sheet.data && <Loading what="the score sheet" />}
          {sheet.error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{sheet.error}</p>}
          {sheet.data && sheet.data.classId === classId && sheet.data.subjectId === subjectId && sheet.data.termId === termId && (
            <SheetEditor
              key={`${pair}:${termId}:${version}`}
              sheet={sheet.data}
              onSaved={async () => { await sheet.refetch(); setVersion((v) => v + 1); }}
            />
          )}
        </>
      )}
    </div>
  );
}

const cellKey = (studentId: string, component: string) => `${studentId}:${component}`;

function SheetEditor({ sheet, onSaved }: { sheet: Sheet; onSaved: () => unknown }) {
  const initial = useMemo(() => {
    const values: Record<string, string> = {};
    for (const st of sheet.students) {
      for (const c of sheet.components) values[cellKey(st.studentId, c.key)] = st.components[c.key] === undefined ? "" : String(st.components[c.key]);
    }
    return values;
  }, [sheet]);
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);

  const problems = useMemo(() => {
    const out: Record<string, string> = {};
    for (const st of sheet.students) {
      for (const c of sheet.components) {
        const raw = values[cellKey(st.studentId, c.key)].trim();
        if (raw === "") continue;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > c.max) out[cellKey(st.studentId, c.key)] = `0 to ${c.max}`;
        else if (Math.round(n * 2) !== n * 2) out[cellKey(st.studentId, c.key)] = "steps of 0.5";
      }
    }
    return out;
  }, [values, sheet]);

  const changed = Object.keys(values).filter((k) => values[k].trim() !== initial[k]);
  const locked = sheet.released;

  const save = async () => {
    const entries = changed.map((k) => {
      const [studentId, component] = k.split(":");
      const raw = values[k].trim();
      return { studentId, component, score: raw === "" ? null : Number(raw) };
    });
    setSaving(true);
    await attempt(
      () => apiPost("/api/grades", { classId: sheet.classId, subjectId: sheet.subjectId, termId: sheet.termId, entries }),
      `${changed.length} mark${changed.length === 1 ? "" : "s"} saved`,
      onSaved,
    );
    setSaving(false);
  };

  const outOf = sheet.components.reduce((n, c) => n + c.max, 0);
  const preview = (studentId: string) =>
    sheet.components.reduce((n, c) => {
      const v = Number(values[cellKey(studentId, c.key)]);
      return n + (Number.isFinite(v) ? v : 0);
    }, 0);

  return (
    <div>
      {locked && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700 flex items-center gap-2">
          <Lock className="w-4 h-4" /> {sheet.termLabel} results for {sheet.className} are released, so these marks are locked. Ask the school admin to withdraw the release to correct one.
        </div>
      )}
      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50">
                <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Student</th>
                {sheet.components.map((c) => (
                  <th key={c.key} className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 text-center">
                    {c.label} <span className="normal-case font-medium">/{c.max}</span>
                  </th>
                ))}
                <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 text-center">Total /{outOf}</th>
                <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6">Grade</th>
              </tr>
            </thead>
            <tbody>
              {sheet.students.length === 0 && (
                <tr><td colSpan={sheet.components.length + 3} className="p-6 text-center text-sm text-slate-500 font-medium">No students are in {sheet.className} for this term&apos;s session.</td></tr>
              )}
              {sheet.students.map((st, row) => {
                const dirty = sheet.components.some((c) => values[cellKey(st.studentId, c.key)].trim() !== initial[cellKey(st.studentId, c.key)]);
                return (
                  <tr key={st.studentId} className="border-b border-slate-50">
                    <td className="p-3 pl-6">
                      <p className="text-sm font-semibold text-slate-800">{st.name}</p>
                      <p className="text-xs text-slate-500 font-mono">{st.admissionNo}</p>
                    </td>
                    {sheet.components.map((c, col) => {
                      const k = cellKey(st.studentId, c.key);
                      return (
                        <td key={c.key} className="p-2 text-center">
                          <input
                            value={values[k]}
                            onChange={(e) => setValues({ ...values, [k]: e.target.value })}
                            disabled={locked}
                            inputMode="decimal"
                            aria-label={`${c.label} for ${st.name}`}
                            aria-invalid={Boolean(problems[k])}
                            title={problems[k]}
                            id={`mark-${row}-${col}`}
                            // Enter or the arrow keys move up and down the column, like a paper mark sheet.
                            onKeyDown={(e) => {
                              const step = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                              if (!step) return;
                              e.preventDefault();
                              document.getElementById(`mark-${row + step}-${col}`)?.focus();
                            }}
                            className={`w-16 rounded-lg border px-2 py-1.5 text-center text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-50 ${
                              problems[k] ? "border-red-400 bg-red-50" : values[k].trim() !== initial[k] ? "border-blue-300 bg-blue-50" : "border-slate-200"
                            }`}
                          />
                        </td>
                      );
                    })}
                    <td className="p-3 text-center text-sm font-bold text-slate-800">{dirty ? preview(st.studentId) : st.total}</td>
                    <td className="p-3 pr-6 text-sm">
                      {!dirty && st.grade ? (
                        <span className="font-bold text-slate-800">{st.grade} <span className="font-medium text-slate-500">{st.remark}</span></span>
                      ) : (
                        <Badge>{dirty ? "unsaved" : "incomplete"}</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      {!locked && (
        <div className="sticky bottom-4 mt-4 flex items-center gap-3">
          <Button onClick={save} disabled={saving || changed.length === 0 || Object.keys(problems).length > 0} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save {changed.length > 0 ? `${changed.length} change${changed.length === 1 ? "" : "s"}` : "marks"}
          </Button>
          {Object.keys(problems).length > 0 && <span className="text-sm text-red-600 font-medium">Fix the marks outlined in red first.</span>}
          {changed.length > 0 && <Button variant="ghost" onClick={() => setValues(initial)}>Undo changes</Button>}
        </div>
      )}
    </div>
  );
}

"use client";

/**
 * A student's report card (/api/grades?studentId=, /api/report-comments):
 * released terms only, for parents and students. Each subject's marks by
 * assessment part, total, grade and remark, with the teachers' approved
 * comments.
 */
import { useState } from "react";
import { useApi } from "@/hooks/use-api";
import { CardContent } from "@/components/ui/card";
import { Loading, Panel, Select } from "@/components/school-admin/kit";

type Subject = { subjectId: string; subjectName: string; components: Record<string, number>; complete: boolean; total: number; grade: string | null; remark: string | null };
type Term = { termId: string; termLabel: string; className: string | null; released: boolean; components: { key: string; label: string; max: number }[]; subjects: Subject[] };
type Results = { studentId: string; name: string; terms: Term[] };
type Comment = { id: string; subjectName: string | null; termId: string; finalText: string | null };

export default function ResultsView({ studentId, firstName }: { studentId: string; firstName: string }) {
  const results = useApi<Results>("/api/grades", { studentId });
  const comments = useApi<Comment[]>("/api/report-comments", { studentId });
  const released = (results.data?.terms ?? []).filter((t) => t.released);
  const [choice, setChoice] = useState("");
  const term = released.find((t) => t.termId === choice) ?? released[released.length - 1];

  if (results.error) return <p role="alert" className="text-sm text-red-600 font-medium">{results.error}</p>;
  if (!results.data) return <Loading what="results" />;
  if (!term) {
    return (
      <Panel>
        <CardContent className="p-8 text-center text-slate-500 font-medium">
          {firstName}&apos;s results appear here once the school releases them at the end of term.
        </CardContent>
      </Panel>
    );
  }

  const outOf = term.components.reduce((n, c) => n + c.max, 0);
  const graded = term.subjects.filter((s) => s.complete);
  const average = graded.length ? Math.round((graded.reduce((n, s) => n + s.total / outOf, 0) / graded.length) * 1000) / 10 : null;
  const termComments = (comments.data ?? []).filter((c) => c.termId === term.termId && c.finalText);
  const general = termComments.filter((c) => !c.subjectName);
  const bySubject = new Map(termComments.filter((c) => c.subjectName).map((c) => [c.subjectName!, c.finalText!]));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {released.length > 1 ? (
          <Select value={term.termId} onChange={(e) => setChoice(e.target.value)} className="max-w-xs bg-white" aria-label="Term">
            {[...released].reverse().map((t) => <option key={t.termId} value={t.termId}>{t.termLabel}</option>)}
          </Select>
        ) : (
          <p className="text-sm font-bold text-slate-800">{term.termLabel}</p>
        )}
        {term.className && <span className="text-sm text-slate-500 font-medium">{term.className}</span>}
        {average !== null && <span className="text-sm font-medium text-slate-600 ml-auto">Average: <b className="text-slate-900">{average}%</b> across {graded.length} subject{graded.length === 1 ? "" : "s"}</span>}
      </div>

      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50">
                <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pl-6">Subject</th>
                {term.components.map((c) => (
                  <th key={c.key} className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 text-center">{c.label} <span className="normal-case font-medium">/{c.max}</span></th>
                ))}
                <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 text-center">Total /{outOf}</th>
                <th className="text-[11px] font-bold text-slate-500 uppercase tracking-wider p-4 pr-6">Grade</th>
              </tr>
            </thead>
            <tbody>
              {term.subjects.map((s) => (
                <tr key={s.subjectId} className="border-b border-slate-50 align-top">
                  <td className="p-4 pl-6">
                    <p className="text-sm font-semibold text-slate-800">{s.subjectName}</p>
                    {bySubject.get(s.subjectName) && <p className="text-xs text-slate-600 mt-1 max-w-md">{bySubject.get(s.subjectName)}</p>}
                  </td>
                  {term.components.map((c) => (
                    <td key={c.key} className="p-4 text-center text-sm text-slate-700">{s.components[c.key] ?? "—"}</td>
                  ))}
                  <td className="p-4 text-center text-sm font-bold text-slate-800">{s.total}</td>
                  <td className="p-4 pr-6 text-sm">{s.grade ? <><b className="text-slate-900">{s.grade}</b> <span className="text-slate-500">{s.remark}</span></> : <span className="text-slate-500">Incomplete</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {general.length > 0 && (
        <Panel className="mt-4">
          <CardContent className="p-6">
            <p className="text-sm font-bold text-slate-800 mb-2">Form teacher&apos;s comment</p>
            {general.map((c) => <p key={c.id} className="text-sm text-slate-700">{c.finalText}</p>)}
          </CardContent>
        </Panel>
      )}
    </div>
  );
}

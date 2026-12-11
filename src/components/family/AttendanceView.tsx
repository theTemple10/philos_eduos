"use client";

/** A student's attendance (/api/attendance?studentId=): this term's summary and the latest days. */
import { useApi } from "@/hooks/use-api";
import { CardContent } from "@/components/ui/card";
import { Badge, Loading, Panel, formatDate } from "@/components/school-admin/kit";
import { useCurrentTerm } from "./use-family";

type Record_ = { id: string; date: string; status: "present" | "absent" | "late" | "excused"; termId: string | null };
const TONE = { present: "green", late: "amber", absent: "red", excused: "slate" } as const;

/** Present and late count as attended. */
export function attendanceSummary(records: Record_[]) {
  const count = (s: Record_["status"]) => records.filter((r) => r.status === s).length;
  const attended = count("present") + count("late");
  return {
    present: count("present"), late: count("late"), absent: count("absent"), excused: count("excused"),
    rate: records.length ? Math.round((attended / records.length) * 100) : null,
  };
}

export default function AttendanceView({ studentId, firstName }: { studentId: string; firstName: string }) {
  const { data: records, error } = useApi<Record_[]>("/api/attendance", { studentId });
  const term = useCurrentTerm();

  if (error) return <p role="alert" className="text-sm text-red-600 font-medium">{error}</p>;
  if (!records) return <Loading what="attendance" />;
  if (records.length === 0) {
    return <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">No attendance has been taken for {firstName} yet.</CardContent></Panel>;
  }

  const thisTerm = term ? records.filter((r) => r.termId === term.id) : [];
  const sum = attendanceSummary(thisTerm.length ? thisTerm : records);

  return (
    <div className="space-y-4">
      <Panel>
        <CardContent className="p-6">
          <p className="text-sm font-semibold text-slate-500">{thisTerm.length && term ? term.label : "All recorded days"}</p>
          <div className="flex flex-wrap items-end gap-6 mt-2">
            {sum.rate !== null && <p className="text-3xl font-extrabold text-slate-800">{sum.rate}% <span className="text-sm font-semibold text-slate-500">attended</span></p>}
            <p className="text-sm font-medium text-slate-600">Present <b>{sum.present}</b> · Late <b>{sum.late}</b> · Absent <b>{sum.absent}</b> · Excused <b>{sum.excused}</b></p>
          </div>
        </CardContent>
      </Panel>
      <Panel>
        <ul className="divide-y divide-slate-50">
          {records.slice(0, 30).map((r) => (
            <li key={r.id} className="flex items-center justify-between px-6 py-2.5">
              <span className="text-sm font-medium text-slate-700">{new Date(`${r.date}T00:00:00`).toLocaleDateString(undefined, { weekday: "short" })}, {formatDate(r.date)}</span>
              <Badge tone={TONE[r.status]}>{r.status}</Badge>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

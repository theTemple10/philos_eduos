"use client";

/**
 * Promotion (/api/enrolments): at the start of a session, place every
 * active student who has no class yet, in bulk, grouped by last session's
 * class; or mark leavers as graduated or withdrawn.
 */
import { useMemo, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Loading, Panel, SectionHeader, Select, attempt, classWithCount, type ClassRow } from "./kit";

type Waiting = { studentId: string; admissionNo: string; name: string; lastClassId: string | null; lastClassName: string | null };
type View = {
  currentSession: { id: string; name: string } | null;
  previousSession: { id: string; name: string } | null;
  waiting: Waiting[];
};

const NO_CLASS = "Not in a class last session";

export default function PromotionSection() {
  const { data: view, isLoading, error, refetch } = useApi<View>("/api/enrolments");
  const { data: classes, refetch: refetchClasses } = useApi<ClassRow[]>("/api/classes");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    const byClass = new Map<string, Waiting[]>();
    for (const w of view?.waiting ?? []) {
      const key = w.lastClassName ?? NO_CLASS;
      byClass.set(key, [...(byClass.get(key) ?? []), w]);
    }
    return [...byClass.entries()];
  }, [view]);

  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    const ok = await attempt(action, message, () => Promise.all([refetch(), refetchClasses()]));
    setBusy(false);
    if (ok) setSelected(new Set());
  };

  const studentIds = [...selected];
  const count = studentIds.length;
  const plural = (n: number) => `${n} student${n === 1 ? "" : "s"}`;
  const targetName = classes?.find((c) => c.id === target)?.name;

  const enrol = () => run(() => apiPost("/api/enrolments", { studentIds, classId: target }), `${plural(count)} placed in ${targetName}`);
  const leave = (status: "graduated" | "withdrawn") =>
    window.confirm(`Mark ${plural(count)} as ${status}? They leave the list of active students; their records are kept.`) &&
    run(() => apiPatch("/api/enrolments", { studentIds, status }), `${plural(count)} marked ${status}`);

  return (
    <div>
      <SectionHeader
        title="Promotion"
        intro={
          view?.currentSession
            ? `Place students in their classes for ${view.currentSession.name}. Everyone below is an active student with no class this session${view.previousSession ? `, grouped by their class in ${view.previousSession.name}` : ""}.`
            : "Place students in their classes at the start of each session."
        }
      />
      {isLoading && !view && <Loading what="students" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}

      {view && !view.currentSession && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">The school admin needs to set the current academic session first.</CardContent></Panel>
      )}

      {view?.currentSession && view.waiting.length === 0 && (
        <Panel><CardContent className="p-8 text-center text-slate-500 font-medium">Every active student has a class for {view.currentSession.name}.</CardContent></Panel>
      )}

      {view?.currentSession && view.waiting.length > 0 && (
        <>
          <Panel className="mb-6 sticky top-20 z-30">
            <CardContent className="p-4 flex flex-wrap items-center gap-3">
              <span className="text-sm font-bold text-slate-800 min-w-[8rem]">{count === 0 ? "Choose students below" : `${plural(count)} chosen`}</span>
              <Select value={target} onChange={(e) => setTarget(e.target.value)} className="max-w-[16rem]" aria-label="Class to place them in">
                <option value="">Class for {view.currentSession.name}…</option>
                {(classes ?? []).map((c) => <option key={c.id} value={c.id}>{classWithCount(c)}</option>)}
              </Select>
              <Button disabled={busy || count === 0 || !target} onClick={enrol} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />} Place in class
              </Button>
              <span className="text-slate-300">|</span>
              <Button variant="outline" disabled={busy || count === 0} onClick={() => leave("graduated")} className="rounded-xl">Mark graduated</Button>
              <Button variant="outline" disabled={busy || count === 0} onClick={() => leave("withdrawn")} className="rounded-xl">Mark withdrawn</Button>
            </CardContent>
          </Panel>

          <div className="space-y-4">
            {groups.map(([group, students]) => {
              const ids = students.map((s) => s.studentId);
              const all = ids.every((id) => selected.has(id));
              return (
                <Panel key={group}>
                  <CardContent className="p-0">
                    <label className="flex items-center gap-3 px-6 py-3 border-b border-slate-100 bg-slate-50/50 cursor-pointer">
                      <input type="checkbox" checked={all} onChange={() => toggle(ids, !all)} className="rounded border-slate-300" />
                      <span className="text-sm font-bold text-slate-800">{group}</span>
                      <span className="text-xs text-slate-500 font-medium">{plural(students.length)}</span>
                    </label>
                    <ul className="divide-y divide-slate-50">
                      {students.map((s) => (
                        <li key={s.studentId}>
                          <label className="flex items-center gap-3 px-6 py-2.5 cursor-pointer hover:bg-slate-50/50">
                            <input type="checkbox" checked={selected.has(s.studentId)} onChange={(e) => toggle([s.studentId], e.target.checked)} className="rounded border-slate-300" />
                            <span className="text-sm font-medium text-slate-800">{s.name}</span>
                            <span className="text-xs text-slate-500 font-mono">{s.admissionNo}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Panel>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

"use client";

/**
 * The assessment scheme editor (/api/assessment-scheme; #27). A school
 * default, optionally overridden per session; otherwise the platform
 * default (CA 20 + CA 20 + Exam 60, WAEC key). Once marks exist under a
 * scheme, what is marked is locked; grades and labels stay editable.
 */
import { useEffect, useState } from "react";
import { Loader2, Lock, Plus, RotateCcw, Save, X } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPut } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ErrorText, Field, Loading, Panel, SectionHeader, Select, attempt } from "./kit";

type Component = { key: string; label: string; max: number };
type Boundary = { grade: string; min: number; remark?: string };
type SchemeView = {
  sessionId: string | null;
  source: "session" | "school" | "platform";
  scheme: { components: Component[]; gradeBoundaries: Boundary[] };
  componentsLocked: boolean;
};
type Session = { id: string; name: string; isCurrent: boolean };

/** Row state: numbers kept as text while typing. */
type ComponentRow = { key: string; label: string; max: string; isNew: boolean };
type BoundaryRow = { grade: string; min: string; remark: string };

const keyFrom = (label: string, taken: string[]) => {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "c$1").slice(0, 16) || "part";
  let key = base;
  for (let i = 2; taken.includes(key); i++) key = `${base}${i}`;
  return key;
};

export default function GradingSection() {
  const { data: sessions } = useApi<Session[]>("/api/sessions");
  const [level, setLevel] = useState<string>(""); // "" = school default
  const [view, setView] = useState<SchemeView | null>(null);
  const [components, setComponents] = useState<ComponentRow[]>([]);
  const [boundaries, setBoundaries] = useState<BoundaryRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (next: SchemeView) => {
    setView(next);
    setComponents(next.scheme.components.map((c) => ({ key: c.key, label: c.label, max: String(c.max), isNew: false })));
    setBoundaries(next.scheme.gradeBoundaries.map((b) => ({ grade: b.grade, min: String(b.min), remark: b.remark ?? "" })));
    setError(null);
  };

  useEffect(() => {
    let cancelled = false;
    setView(null);
    apiGet<SchemeView>("/api/assessment-scheme", level ? { sessionId: level } : undefined)
      .then((v) => !cancelled && load(v))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Couldn't load the scheme."));
    return () => { cancelled = true; };
  }, [level]);

  const locked = view?.componentsLocked ?? false;
  const total = components.reduce((sum, c) => sum + (Number(c.max) || 0), 0);
  const levelName = level ? sessions?.find((s) => s.id === level)?.name ?? "this session" : "the school";
  const ownsScheme = view ? (level ? view.source === "session" : view.source === "school") : false;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await apiPut<SchemeView>("/api/assessment-scheme", {
        sessionId: level || null,
        components: components.map((c) => ({ key: c.key, label: c.label, max: Number(c.max) })),
        gradeBoundaries: boundaries.map((b) => ({ grade: b.grade, min: Number(b.min), ...(b.remark.trim() ? { remark: b.remark } : {}) })),
      });
      load(saved);
      toast.success("Scheme saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the scheme.");
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    const to = level ? "the school's default" : "the platform default (CA 20 + CA 20 + Exam 60, WAEC grades)";
    if (!window.confirm(`Stop using ${levelName}'s own scheme and fall back to ${to}?`)) return;
    attempt(async () => load(await apiDelete<SchemeView>("/api/assessment-scheme", level ? { sessionId: level } : undefined)), "Scheme reset");
  };

  const sourceNote = !view
    ? ""
    : view.source === "platform"
      ? "Using the platform default. Edit and save to give your school its own."
      : view.source === "school" && level
        ? `${levelName} follows the school's default. Saving here gives ${levelName} its own scheme.`
        : `${levelName === "the school" ? "Your school's" : `${levelName}'s`} own scheme.`;

  return (
    <div>
      <SectionHeader
        title="Grading"
        intro="How marks are given and graded. Grades are percentages of the total, so a scheme out of 100 or 150 grades the same way."
      />
      <div className="max-w-xs mb-6">
        <Field label="Scheme for">
          <Select value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">School default</option>
            {(sessions ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.isCurrent ? " (current)" : ""}</option>)}
          </Select>
        </Field>
      </div>
      {!view && !error && <Loading what="scheme" />}
      {view && (
        <>
          <p className="text-sm text-slate-600 font-medium mb-4">{sourceNote}</p>
          {locked && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-xl px-4 py-3 mb-4 flex items-start gap-2">
              <Lock className="w-4 h-4 mt-0.5 shrink-0" />
              Marks have been entered under this scheme, so what is marked (the parts and their maximums) can&apos;t change. You can still rename parts and change the grades.
            </p>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel>
              <CardContent className="p-6">
                <h2 className="text-base font-bold text-slate-800 mb-1">What is marked</h2>
                <p className="text-sm text-slate-500 mb-4">Total: <span className="font-bold text-slate-800">{total}</span> marks</p>
                <div className="space-y-2">
                  {components.map((c, i) => (
                    <div key={i} className="grid grid-cols-[1fr_6rem_2rem] gap-2 items-center">
                      <Input
                        aria-label="Part name"
                        value={c.label}
                        maxLength={30}
                        onChange={(e) => {
                          const label = e.target.value;
                          setComponents((rows) => rows.map((r, j) => j !== i ? r : { ...r, label, key: r.isNew ? keyFrom(label, rows.filter((_, k) => k !== i).map((x) => x.key)) : r.key }));
                        }}
                      />
                      <Input
                        aria-label={`${c.label} out of`}
                        value={c.max}
                        inputMode="numeric"
                        disabled={locked && !c.isNew}
                        onChange={(e) => setComponents((rows) => rows.map((r, j) => (j === i ? { ...r, max: e.target.value } : r)))}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${c.label}`}
                        disabled={locked || components.length <= 1}
                        className="h-8 w-8 text-slate-400 hover:text-red-600 rounded-full"
                        onClick={() => setComponents((rows) => rows.filter((_, j) => j !== i))}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  ))}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked || components.length >= 6}
                  className="mt-3 gap-1.5 rounded-xl"
                  onClick={() => setComponents((rows) => [...rows, { key: keyFrom("part", rows.map((r) => r.key)), label: "", max: "", isNew: true }])}
                >
                  <Plus className="w-3.5 h-3.5" /> Add part
                </Button>
              </CardContent>
            </Panel>

            <Panel>
              <CardContent className="p-6">
                <h2 className="text-base font-bold text-slate-800 mb-1">Grades</h2>
                <p className="text-sm text-slate-500 mb-4">Lowest percentage for each grade. One grade must start at 0.</p>
                <div className="space-y-2">
                  {boundaries.map((b, i) => (
                    <div key={i} className="grid grid-cols-[5rem_5rem_1fr_2rem] gap-2 items-center">
                      <Input aria-label="Grade" value={b.grade} maxLength={5} onChange={(e) => setBoundaries((rows) => rows.map((r, j) => (j === i ? { ...r, grade: e.target.value } : r)))} />
                      <Input aria-label={`${b.grade} from %`} value={b.min} inputMode="decimal" onChange={(e) => setBoundaries((rows) => rows.map((r, j) => (j === i ? { ...r, min: e.target.value } : r)))} />
                      <Input aria-label={`${b.grade} remark`} value={b.remark} placeholder="Remark (optional)" maxLength={40} onChange={(e) => setBoundaries((rows) => rows.map((r, j) => (j === i ? { ...r, remark: e.target.value } : r)))} />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove grade ${b.grade}`}
                        disabled={boundaries.length <= 2}
                        className="h-8 w-8 text-slate-400 hover:text-red-600 rounded-full"
                        onClick={() => setBoundaries((rows) => rows.filter((_, j) => j !== i))}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  ))}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={boundaries.length >= 15}
                  className="mt-3 gap-1.5 rounded-xl"
                  onClick={() => setBoundaries((rows) => [...rows, { grade: "", min: "", remark: "" }])}
                >
                  <Plus className="w-3.5 h-3.5" /> Add grade
                </Button>
              </CardContent>
            </Panel>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button onClick={save} disabled={saving} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save scheme for {levelName}
            </Button>
            {ownsScheme && (
              <Button variant="ghost" onClick={reset} className="gap-2 text-slate-600">
                <RotateCcw className="w-4 h-4" /> Reset to {level ? "school default" : "platform default"}
              </Button>
            )}
            <ErrorText>{error}</ErrorText>
          </div>
        </>
      )}
      {error && !view && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

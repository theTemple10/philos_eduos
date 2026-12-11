"use client";

/**
 * Academic sessions and their terms (/api/sessions, /api/terms; #27).
 * One session and one term are current; the current session decides which
 * class each student is in, so switching it is a promotion step.
 */
import { useState } from "react";
import { CalendarRange, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, ErrorText, Field, Loading, Panel, SectionHeader, Select, attempt, formatDate } from "./kit";

type Term = { id: string; sessionId: string; number: number; label: string; startsOn: string; endsOn: string; isCurrent: boolean };
type Session = { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean; enrolled: number; terms: Term[] };

const TERM_NAMES = ["First", "Second", "Third"];

export default function SessionsSection() {
  const { data: sessions, isLoading, error, refetch } = useApi<Session[]>("/api/sessions");
  const [showForm, setShowForm] = useState(false);
  const current = sessions?.find((s) => s.isCurrent) ?? null;

  const makeCurrent = (s: Session) => {
    const warning =
      `Make ${s.name} the current session?\n\n` +
      `Students' classes come from their enrolment in the current session. ` +
      (s.enrolled === 0
        ? "Nobody is enrolled in this session yet, so every student will show no class until the registrar enrols them."
        : `${s.enrolled} student(s) are enrolled in it; anyone not enrolled will show no class.`) +
      (current ? `\n\n${current.name}'s current term will end.` : "");
    if (window.confirm(warning)) attempt(() => apiPatch("/api/sessions", { id: s.id, current: true }), `${s.name} is now the current session`, refetch);
  };

  return (
    <div>
      <SectionHeader
        title="Sessions & terms"
        intro="Set up each academic session and its three terms. Marks, attendance, results and fees all belong to a term."
        action={
          <Button className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl shadow-md" onClick={() => setShowForm((v) => !v)}>
            <Plus className="w-4 h-4" /> New session
          </Button>
        }
      />
      {showForm && <NewSession hasCurrent={Boolean(current)} onDone={() => { setShowForm(false); refetch(); }} />}
      {isLoading && !sessions && <Loading what="sessions" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      {sessions && sessions.length === 0 && !showForm && (
        <Panel><CardContent className="p-6 text-sm text-slate-600 font-medium">No sessions yet. Create this year&apos;s session, then add its terms.</CardContent></Panel>
      )}
      <div className="space-y-6">
        {(sessions ?? []).map((s) => (
          <Panel key={s.id}>
            <CardContent className="p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
                <div>
                  <h2 className="text-xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
                    <CalendarRange className="w-5 h-5 text-slate-400" /> {s.name} {s.isCurrent && <Badge tone="green">current</Badge>}
                  </h2>
                  <p className="text-sm text-slate-500 font-medium">
                    {formatDate(s.startsOn)} – {formatDate(s.endsOn)} · {s.enrolled} student{s.enrolled === 1 ? "" : "s"} enrolled
                  </p>
                </div>
                <div className="flex gap-2">
                  {!s.isCurrent && (
                    <Button size="sm" variant="outline" className="rounded-xl font-semibold" onClick={() => makeCurrent(s)}>
                      Make current
                    </Button>
                  )}
                  {!s.isCurrent && s.enrolled === 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ${s.name}`}
                      className="text-red-600 hover:bg-red-50 rounded-xl"
                      onClick={() => window.confirm(`Delete ${s.name} and its terms? Only possible while nothing has been recorded in it.`) && attempt(() => apiDelete("/api/sessions", { id: s.id }), `${s.name} deleted`, refetch)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {s.terms.map((t) => <TermRow key={t.id} term={t} sessionCurrent={s.isCurrent} onChange={refetch} />)}
              </div>
              {s.terms.length < 3 && <NewTerm key={s.terms.length} session={s} onDone={refetch} />}
            </CardContent>
          </Panel>
        ))}
      </div>
    </div>
  );
}

function NewSession({ hasCurrent, onDone }: { hasCurrent: boolean; onDone: () => void }) {
  const year = new Date().getFullYear();
  const [startYear, setStartYear] = useState(String(new Date().getMonth() >= 6 ? year : year - 1));
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [current, setCurrent] = useState(!hasCurrent);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = /^\d{4}$/.test(startYear) ? `${startYear}/${Number(startYear) + 1}` : "";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiPost("/api/sessions", { name, startsOn, endsOn, current });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the session.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-4 items-end">
          <Field label="Session" hint={name ? `Named ${name}` : "Enter the year it starts"}>
            <Input value={startYear} onChange={(e) => setStartYear(e.target.value)} inputMode="numeric" maxLength={4} required />
          </Field>
          <Field label="Starts"><Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required /></Field>
          <Field label="Ends"><Input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} required /></Field>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700 pb-2">
            <input type="checkbox" checked={current} onChange={(e) => setCurrent(e.target.checked)} className="rounded border-slate-300" />
            Make it the current session
          </label>
          <div className="md:col-span-4 flex items-center gap-3">
            <Button type="submit" disabled={submitting || !name} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Create {name || "session"}
            </Button>
            {current && hasCurrent && <span className="text-xs text-amber-700 font-medium">Students will show no class until they are enrolled in it.</span>}
            <ErrorText>{error}</ErrorText>
          </div>
        </form>
      </CardContent>
    </Panel>
  );
}

function TermRow({ term, sessionCurrent, onChange }: { term: Term; sessionCurrent: boolean; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [startsOn, setStartsOn] = useState(term.startsOn);
  const [endsOn, setEndsOn] = useState(term.endsOn);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (await attempt(() => apiPatch("/api/terms", { id: term.id, startsOn, endsOn }), `${term.label} updated`, onChange)) setEditing(false);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50/50 px-4 py-3">
      {editing ? (
        <form onSubmit={save} className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-slate-800 mr-2">{TERM_NAMES[term.number - 1]} term</span>
          <Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="w-auto" aria-label="Starts" />
          <span className="text-slate-400">–</span>
          <Input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className="w-auto" aria-label="Ends" />
          <Button type="submit" size="sm" className="rounded-xl">Save</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
        </form>
      ) : (
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold text-slate-800">{TERM_NAMES[term.number - 1]} term</span>
          <span className="text-sm text-slate-500">{formatDate(term.startsOn)} – {formatDate(term.endsOn)}</span>
          {term.isCurrent && <Badge tone="green">current</Badge>}
        </div>
      )}
      {!editing && (
        <div className="flex items-center gap-1">
          {!term.isCurrent && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!sessionCurrent}
              title={sessionCurrent ? undefined : "Make the session current first"}
              className="rounded-xl font-semibold"
              onClick={() => attempt(() => apiPatch("/api/terms", { id: term.id, current: true }), `${term.label} is now the current term`, onChange)}
            >
              Make current
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={`Edit ${term.label} dates`} className="text-slate-400 hover:text-slate-900 rounded-full" onClick={() => setEditing(true)}>
            <Pencil className="w-4 h-4" />
          </Button>
          {!term.isCurrent && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${term.label}`}
              className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
              onClick={() => window.confirm(`Delete ${term.label}? Only possible while nothing has been recorded in it.`) && attempt(() => apiDelete("/api/terms", { id: term.id }), `${term.label} deleted`, onChange)}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function NewTerm({ session, onDone }: { session: Session; onDone: () => void }) {
  const free = [1, 2, 3].filter((n) => !session.terms.some((t) => t.number === n));
  const [number, setNumber] = useState(String(free[0]));
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiPost("/api/terms", { sessionId: session.id, number: Number(number), startsOn, endsOn });
      setStartsOn(""); setEndsOn("");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add the term.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto] items-end">
      <Field label="Add term">
        <Select value={number} onChange={(e) => setNumber(e.target.value)}>
          {free.map((n) => <option key={n} value={n}>{TERM_NAMES[n - 1]} term</option>)}
        </Select>
      </Field>
      <Field label="Starts"><Input type="date" value={startsOn} min={session.startsOn} max={session.endsOn} onChange={(e) => setStartsOn(e.target.value)} required /></Field>
      <Field label="Ends"><Input type="date" value={endsOn} min={startsOn || session.startsOn} max={session.endsOn} onChange={(e) => setEndsOn(e.target.value)} required /></Field>
      <Button type="submit" variant="outline" disabled={submitting} className="gap-2 font-semibold rounded-xl">
        {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add
      </Button>
      <div className="md:col-span-4"><ErrorText>{error}</ErrorText></div>
    </form>
  );
}

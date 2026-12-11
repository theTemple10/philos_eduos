"use client";

/**
 * Fee schedules (/api/payments, fees:manage): what a term's fees are, for
 * every class or one; then invoice the students enrolled this session.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Pencil, Plus, Receipt, Trash2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiDelete, apiPost } from "@/lib/api/client";
import { PAYMENT_ACTIONS } from "@/lib/payments/actions";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, Loading, Panel, SectionHeader, Select, Table, attempt, formatDate, type ClassRow } from "@/components/school-admin/kit";
import { koboToInput, naira, termLabel, toKobo, type FeeSchedule } from "./money";

type Term = { id: string; number: number; label: string; isCurrent: boolean };
type Session = { id: string; name: string; isCurrent: boolean; terms: Term[] };

const dark = "bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl";
const post = (body: Record<string, unknown>) => apiPost("/api/payments", body);

export default function FeeSchedulesSection() {
  const { data: schedules, isLoading, error, refetch } = useApi<FeeSchedule[]>("/api/payments", { section: "feeSchedules" });
  const { data: sessions } = useApi<Session[]>("/api/sessions");
  const { data: classes } = useApi<ClassRow[]>("/api/classes");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const terms = (sessions ?? []).flatMap((s) => s.terms);

  return (
    <div>
      <SectionHeader
        title="Fee schedules"
        intro="Set each term's fees, for every class or just one, then invoice the students enrolled this session. Changing a fee doesn't change invoices already issued."
        action={
          <Button className={`${dark} shadow-md`} onClick={() => setShowForm((v) => !v)}>
            <Plus className="w-4 h-4" /> New fee
          </Button>
        }
      />
      {showForm && (
        <ScheduleForm
          terms={terms}
          classes={classes ?? []}
          onDone={() => { setShowForm(false); refetch(); }}
        />
      )}
      {isLoading && !schedules && <Loading what="fee schedules" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table
          head={["Fee", "Amount", "Term", "Due", "For", "Invoices", "Active", "Invoice students", ""]}
          empty={schedules && schedules.length === 0 ? "No fees yet. Add the first one for this term." : undefined}
        >
          {(schedules ?? []).map((f) =>
            editing === f.id ? (
              <tr key={f.id} className="border-b border-slate-50 bg-slate-50/60">
                <td colSpan={9} className="p-4 pl-6 pr-6">
                  <EditForm fee={f} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refetch(); }} />
                </td>
              </tr>
            ) : (
              <tr key={f.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                <td className="p-4 pl-6 text-sm font-semibold text-slate-800">{f.title}</td>
                <td className="p-4 text-sm font-bold text-slate-700 whitespace-nowrap">{naira(f.amountKobo)}</td>
                <td className="p-4 text-sm text-slate-500 font-medium whitespace-nowrap">{termLabel(f.termNumber, f.sessionName)}</td>
                <td className="p-4 text-sm text-slate-500 font-medium whitespace-nowrap">{formatDate(f.dueOn)}</td>
                <td className="p-4 text-sm font-medium text-slate-700">{f.className ?? "Every class"}</td>
                <td className="p-4 text-sm font-medium text-slate-700">{f.invoiceCount}</td>
                <td className="p-4">
                  <Switch
                    checked={f.active}
                    aria-label={`${f.title} is active`}
                    onCheckedChange={() => attempt(() => post({ action: PAYMENT_ACTIONS.updateFeeSchedule, id: f.id, active: !f.active }), `${f.title} ${f.active ? "paused" : "active again"}`, refetch)}
                  />
                </td>
                <td className="p-4"><Generate fee={f} classes={classes ?? []} onDone={refetch} /></td>
                <td className="p-4 pr-6 text-right whitespace-nowrap">
                  <Button variant="ghost" size="icon" aria-label={`Edit ${f.title}`} className="text-slate-400 hover:text-slate-900 rounded-full" onClick={() => setEditing(f.id)}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${f.title}`}
                    className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full"
                    onClick={() => window.confirm(`Delete ${f.title}? Only possible before any invoice is issued; otherwise switch it off.`) && attempt(() => apiDelete("/api/payments", { id: f.id }), `${f.title} deleted`, refetch)}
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

function ScheduleForm({ terms, classes, onDone }: { terms: Term[]; classes: ClassRow[]; onDone: () => void }) {
  const current = terms.find((t) => t.isCurrent);
  const [form, setForm] = useState({ title: "", amount: "", termId: current?.id ?? "", dueOn: "", classId: "" });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const amountKobo = toKobo(form.amount);
    if (amountKobo === null) { setProblem("Enter the amount in naira, e.g. 150000 or 150,000.50."); return; }
    setProblem(null);
    setSaving(true);
    const ok = await attempt(
      () => post({ action: PAYMENT_ACTIONS.createFeeSchedule, title: form.title, amountKobo, termId: form.termId, dueOn: form.dueOn, classId: form.classId || null }),
      `${form.title} added`,
    );
    setSaving(false);
    if (ok) onDone();
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6">
        {terms.length === 0 ? (
          <p className="text-sm text-slate-600 font-medium">Fees belong to a term. The school admin needs to add this session&apos;s terms first.</p>
        ) : (
          <form onSubmit={submit} className="grid gap-4 md:grid-cols-5">
            <Field label="Fee"><Input value={form.title} onChange={set("title")} required maxLength={120} placeholder="e.g. Tuition" /></Field>
            <Field label="Amount (₦)"><Input value={form.amount} onChange={set("amount")} required inputMode="decimal" placeholder="e.g. 150,000" /></Field>
            <Field label="Term">
              <Select value={form.termId} onChange={set("termId")} required>
                <option value="" disabled>Choose a term…</option>
                {terms.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Due date"><Input type="date" value={form.dueOn} onChange={set("dueOn")} required /></Field>
            <Field label="For">
              <Select value={form.classId} onChange={set("classId")}>
                <option value="">Every class</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name} only</option>)}
              </Select>
            </Field>
            <div className="md:col-span-5 flex items-center gap-3">
              <Button type="submit" disabled={saving} className={dark}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add fee
              </Button>
              {problem && <p role="alert" className="text-sm text-red-600 font-medium">{problem}</p>}
            </div>
          </form>
        )}
      </CardContent>
    </Panel>
  );
}

function EditForm({ fee, onClose, onSaved }: { fee: FeeSchedule; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(fee.title);
  const [amount, setAmount] = useState(koboToInput(fee.amountKobo));
  const [dueOn, setDueOn] = useState(fee.dueOn);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const amountKobo = toKobo(amount);
    if (amountKobo === null) { setProblem("Enter the amount in naira."); return; }
    const changes: Record<string, unknown> = {};
    if (title.trim() !== fee.title) changes.title = title.trim();
    if (amountKobo !== fee.amountKobo) changes.amountKobo = amountKobo;
    if (dueOn !== fee.dueOn) changes.dueOn = dueOn;
    if (Object.keys(changes).length === 0) { onClose(); return; }
    setSaving(true);
    const ok = await attempt(() => post({ action: PAYMENT_ACTIONS.updateFeeSchedule, id: fee.id, ...changes }), `${title} updated`);
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <form onSubmit={save} className="grid gap-4 md:grid-cols-4 items-end">
      <Field label="Fee"><Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} /></Field>
      <Field label="Amount (₦)" hint={fee.invoiceCount > 0 ? `The ${fee.invoiceCount} invoice${fee.invoiceCount === 1 ? "" : "s"} already issued keep the old amount.` : undefined}>
        <Input value={amount} onChange={(e) => setAmount(e.target.value)} required inputMode="decimal" />
      </Field>
      <Field label="Due date"><Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} required /></Field>
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={saving} className={dark}>{saving && <Loader2 className="w-4 h-4 animate-spin" />} Save</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
      {problem && <p role="alert" className="md:col-span-4 text-sm text-red-600 font-medium">{problem}</p>}
    </form>
  );
}

/** Invoice every active student enrolled this session (in the fee's class, or a chosen one). */
function Generate({ fee, classes, onDone }: { fee: FeeSchedule; classes: ClassRow[]; onDone: () => unknown }) {
  const [classId, setClassId] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await post({ action: PAYMENT_ACTIONS.generateInvoices, feeScheduleId: fee.id, classId: classId || null }) as { created: number };
      toast.success(res.created === 0 ? "Everyone there already has this invoice." : `${res.created} invoice${res.created === 1 ? "" : "s"} issued for ${fee.title}`);
      await onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't issue the invoices.");
    } finally {
      setBusy(false);
    }
  };
  if (!fee.active) return <span className="text-xs text-slate-500 font-medium">Switched off</span>;
  return (
    <div className="flex items-center gap-2">
      {!fee.classId && (
        <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="min-w-[9rem]" aria-label={`Who to invoice for ${fee.title}`}>
          <option value="">Every class</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      )}
      <Button variant="outline" size="sm" disabled={busy} className="rounded-xl gap-1.5 whitespace-nowrap" onClick={run}>
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Receipt className="w-3.5 h-3.5" />} Issue
      </Button>
    </div>
  );
}

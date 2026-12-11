"use client";

/**
 * Invoices (/api/payments): who owes what. The bursar records money paid
 * outside Paystack (cash, transfer, POS, cheque), cancels an invoice issued
 * in error, or invoices one student (e.g. a late admission).
 */
import { useMemo, useState } from "react";
import { Ban, Banknote, Loader2, Plus } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiPost } from "@/lib/api/client";
import { PAYMENT_ACTIONS } from "@/lib/payments/actions";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, Field, Loading, Panel, SectionHeader, Select, Table, attempt, formatDate, studentName, type StudentRow } from "@/components/school-admin/kit";
import { isOverdue, koboToInput, naira, owed, toKobo, type FeeSchedule, type Invoice } from "./money";

const STATUS_TONE = { pending: "amber", partial: "blue", paid: "green", cancelled: "slate" } as const;
const FILTERS = {
  outstanding: (i: Invoice) => i.status === "pending" || i.status === "partial",
  overdue: isOverdue,
  paid: (i: Invoice) => i.status === "paid",
  cancelled: (i: Invoice) => i.status === "cancelled",
  all: () => true,
} as const;
type Filter = keyof typeof FILTERS;

const dark = "bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl";
const post = (body: Record<string, unknown>) => apiPost("/api/payments", body);

export default function InvoicesSection() {
  const { data: invoices, isLoading, error, refetch } = useApi<Invoice[]>("/api/payments", { section: "invoices" });
  const { data: schedules } = useApi<FeeSchedule[]>("/api/payments", { section: "feeSchedules" });
  const [filter, setFilter] = useState<Filter>("outstanding");
  const [fee, setFee] = useState("");
  const [search, setSearch] = useState("");
  const [paying, setPaying] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (invoices ?? []).filter(
      (i) => FILTERS[filter](i) && (!fee || i.feeScheduleId === fee) && (!q || `${i.studentName} ${i.title}`.toLowerCase().includes(q)),
    );
  }, [invoices, filter, fee, search]);

  const live = shown.filter((i) => i.status !== "cancelled");
  const billed = live.reduce((n, i) => n + i.amountKobo, 0);
  const collected = live.reduce((n, i) => n + i.paidAmountKobo, 0);

  return (
    <div>
      <SectionHeader
        title="Invoices"
        intro="Who owes what. Record money paid at the bank or in cash here; Paystack payments are applied automatically."
        action={
          <Button className={`${dark} shadow-md`} onClick={() => setAdding((v) => !v)}>
            <Plus className="w-4 h-4" /> Invoice a student
          </Button>
        }
      />
      {adding && <AddInvoice schedules={(schedules ?? []).filter((f) => f.active)} onDone={() => { setAdding(false); refetch(); }} />}

      <div className="grid gap-4 md:grid-cols-3 mb-6">
        {[
          ["Billed", billed],
          ["Collected", collected],
          ["Still owed", billed - collected],
        ].map(([label, value]) => (
          <Panel key={label as string}>
            <CardContent className="p-5">
              <p className="text-sm font-semibold text-slate-500">{label} <span className="font-medium">(shown below)</span></p>
              <p className="text-2xl font-extrabold text-slate-800 mt-1">{naira(value as number)}</p>
            </CardContent>
          </Panel>
        ))}
      </div>

      <div className="flex flex-wrap gap-3 mb-4">
        <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="max-w-[11rem] bg-white" aria-label="Which invoices">
          <option value="outstanding">Outstanding</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Paid</option>
          <option value="cancelled">Cancelled</option>
          <option value="all">All</option>
        </Select>
        <Select value={fee} onChange={(e) => setFee(e.target.value)} className="max-w-[14rem] bg-white" aria-label="Fee">
          <option value="">Every fee</option>
          {(schedules ?? []).map((f) => <option key={f.id} value={f.id}>{f.title}{f.className ? ` (${f.className})` : ""}</option>)}
        </Select>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by student or fee" className="max-w-xs bg-white" aria-label="Search invoices" />
      </div>

      {isLoading && !invoices && <Loading what="invoices" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table
          head={["Student", "Fee", "Amount", "Paid", "Owed", "Due", "Status", ""]}
          empty={invoices && shown.length === 0 ? (invoices.length === 0 ? "No invoices yet. Issue them from Fee schedules." : "No invoices match.") : undefined}
        >
          {shown.map((i) =>
            paying === i.id ? (
              <tr key={i.id} className="border-b border-slate-50 bg-slate-50/60">
                <td colSpan={8} className="p-4 pl-6 pr-6">
                  <RecordPayment invoice={i} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); refetch(); }} />
                </td>
              </tr>
            ) : (
              <tr key={i.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                <td className="p-4 pl-6 text-sm font-semibold text-slate-800">{i.studentName}</td>
                <td className="p-4 text-sm text-slate-600 font-medium">{i.title}</td>
                <td className="p-4 text-sm font-bold text-slate-700 whitespace-nowrap">{naira(i.amountKobo)}</td>
                <td className="p-4 text-sm text-slate-500 font-medium whitespace-nowrap">{naira(i.paidAmountKobo)}</td>
                <td className="p-4 text-sm font-bold text-slate-800 whitespace-nowrap">{i.status === "cancelled" ? "—" : naira(owed(i))}</td>
                <td className="p-4 text-sm text-slate-500 font-medium whitespace-nowrap">
                  {formatDate(i.dueOn)} {isOverdue(i) && <Badge tone="red">overdue</Badge>}
                </td>
                <td className="p-4"><Badge tone={STATUS_TONE[i.status]}>{i.status}</Badge></td>
                <td className="p-4 pr-6 text-right whitespace-nowrap">
                  {owed(i) > 0 && (
                    <Button variant="outline" size="sm" className="rounded-xl gap-1.5" onClick={() => setPaying(i.id)}>
                      <Banknote className="w-3.5 h-3.5" /> Record payment
                    </Button>
                  )}
                  {i.status === "pending" && i.paidAmountKobo === 0 && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Cancel ${i.title} for ${i.studentName}`}
                      className="text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-full ml-1"
                      onClick={() => {
                        const reason = window.prompt(`Cancel ${i.title} (${naira(i.amountKobo)}) for ${i.studentName}? Give a short reason for the record.`);
                        if (reason !== null) attempt(() => post({ action: PAYMENT_ACTIONS.cancelInvoice, invoiceId: i.id, reason: reason.trim() || null }), "Invoice cancelled", refetch);
                      }}
                    >
                      <Ban className="w-4 h-4" />
                    </Button>
                  )}
                </td>
              </tr>
            ),
          )}
        </Table>
      </Panel>
    </div>
  );
}

function RecordPayment({ invoice, onClose, onSaved }: { invoice: Invoice; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState(koboToInput(owed(invoice)));
  const [method, setMethod] = useState("bank_transfer");
  const [receipt, setReceipt] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const amountKobo = toKobo(amount);
    if (amountKobo === null) { setProblem("Enter the amount in naira."); return; }
    if (amountKobo > owed(invoice)) { setProblem(`That's more than the ${naira(owed(invoice))} still owed.`); return; }
    setProblem(null);
    setSaving(true);
    const ok = await attempt(
      () => post({ action: PAYMENT_ACTIONS.recordPayment, invoiceId: invoice.id, amountKobo, method, receipt: receipt.trim() || null }),
      `${naira(amountKobo)} recorded for ${invoice.studentName}`,
    );
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <form onSubmit={save}>
      <p className="text-sm font-bold text-slate-800 mb-3">
        {invoice.title} for {invoice.studentName}: {naira(owed(invoice))} owed
      </p>
      <div className="grid gap-4 md:grid-cols-4 items-end">
        <Field label="Amount received (₦)"><Input value={amount} onChange={(e) => setAmount(e.target.value)} required inputMode="decimal" /></Field>
        <Field label="Paid by">
          <Select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="bank_transfer">Bank transfer</option>
            <option value="cash">Cash</option>
            <option value="pos">POS</option>
            <option value="cheque">Cheque</option>
          </Select>
        </Field>
        <Field label="Teller or receipt no. (optional)"><Input value={receipt} onChange={(e) => setReceipt(e.target.value)} maxLength={100} /></Field>
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={saving} className={dark}>{saving && <Loader2 className="w-4 h-4 animate-spin" />} Record</Button>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
      {problem && <p role="alert" className="mt-3 text-sm text-red-600 font-medium">{problem}</p>}
      <p className="mt-3 text-xs text-slate-500">Recorded payments can&apos;t be edited or deleted, so check the amount against the bank alert or receipt first.</p>
    </form>
  );
}

function AddInvoice({ schedules, onDone }: { schedules: FeeSchedule[]; onDone: () => void }) {
  const { data: students } = useApi<StudentRow[]>("/api/students");
  const [studentId, setStudentId] = useState("");
  const [feeScheduleId, setFeeScheduleId] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const ok = await attempt(() => post({ action: PAYMENT_ACTIONS.createInvoice, studentId, feeScheduleId }), "Invoice issued");
    setSaving(false);
    if (ok) onDone();
  };

  return (
    <Panel className="mb-6">
      <CardContent className="p-6">
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3 items-end">
          <Field label="Student">
            <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
              <option value="" disabled>Choose a student…</option>
              {(students ?? []).filter((s) => s.status === "active").map((s) => (
                <option key={s.id} value={s.id}>{studentName(s)} · {s.admissionNo}{s.className ? ` · ${s.className}` : ""}</option>
              ))}
            </Select>
          </Field>
          <Field label="Fee">
            <Select value={feeScheduleId} onChange={(e) => setFeeScheduleId(e.target.value)} required>
              <option value="" disabled>Choose a fee…</option>
              {schedules.map((f) => <option key={f.id} value={f.id}>{f.title} · {naira(f.amountKobo)}{f.className ? ` (${f.className})` : ""}</option>)}
            </Select>
          </Field>
          <div>
            <Button type="submit" disabled={saving} className={dark}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Issue invoice</Button>
          </div>
        </form>
      </CardContent>
    </Panel>
  );
}

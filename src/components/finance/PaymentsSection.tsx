"use client";

/**
 * Payments (/api/payments, payments:read): every payment, from Paystack or
 * recorded by the bursar. Payments Paystack took but that didn't match the
 * invoice are flagged "needs review" and listed first.
 */
import { useMemo, useState } from "react";
import { useApi } from "@/hooks/use-api";
import { CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge, Loading, Panel, SectionHeader, Select, Table } from "@/components/school-admin/kit";
import { METHOD_LABELS, naira, type Payment } from "./money";

const STATUS = {
  completed: { tone: "green", label: "received" },
  pending: { tone: "slate", label: "started" },
  failed: { tone: "slate", label: "failed" },
  needs_review: { tone: "red", label: "needs review" },
} as const;

export default function PaymentsSection() {
  const { data: payments, isLoading, error } = useApi<Payment[]>("/api/payments");
  const [filter, setFilter] = useState("completed");
  const [search, setSearch] = useState("");

  const review = (payments ?? []).filter((p) => p.status === "needs_review");
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (payments ?? []).filter(
      (p) => (!filter || p.status === filter) && (!q || `${p.studentName} ${p.description} ${p.reference}`.toLowerCase().includes(q)),
    );
  }, [payments, filter, search]);
  const total = shown.filter((p) => p.status === "completed").reduce((n, p) => n + p.amountKobo, 0);

  return (
    <div>
      <SectionHeader title="Payments" intro="Every payment received, online through Paystack or recorded at the bursary." />

      {review.length > 0 && (
        <Panel className="mb-6 ring-1 ring-red-200">
          <CardContent className="p-5">
            <p className="text-sm font-bold text-red-700">
              {review.length} Paystack payment{review.length === 1 ? "" : "s"} need{review.length === 1 ? "s" : ""} checking
            </p>
            <p className="text-sm text-slate-600 mt-1">
              Paystack took money that didn&apos;t match what the invoice still owed (for example, the invoice was paid another way first).
              The invoice was left unchanged. Check each one in your Paystack dashboard: refund it there, or, if the money
              should count towards a fee, record it on that invoice as a bank transfer with the Paystack reference as the receipt number.
            </p>
            <ul className="mt-3 space-y-1 text-sm">
              {review.map((p) => (
                <li key={p.id} className="font-medium text-slate-800">
                  {p.studentName}: {naira(p.amountKobo)} for {p.description} <span className="font-mono text-xs text-slate-500">({p.reference})</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Panel>
      )}

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="max-w-[11rem] bg-white" aria-label="Which payments">
          <option value="completed">Received</option>
          <option value="needs_review">Needs review</option>
          <option value="pending">Started, not finished</option>
          <option value="failed">Failed</option>
          <option value="">All</option>
        </Select>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by student, fee or reference" className="max-w-xs bg-white" aria-label="Search payments" />
        {total > 0 && <span className="text-sm font-bold text-slate-700">{naira(total)} received (shown below)</span>}
      </div>

      {isLoading && !payments && <Loading what="payments" />}
      {error && <p role="alert" className="text-sm text-red-600 font-medium mb-4">{error}</p>}
      <Panel>
        <Table head={["Date", "Student", "For", "Amount", "Method", "Status", "Reference"]} empty={payments && shown.length === 0 ? "No payments match." : undefined}>
          {shown.map((p) => (
            <tr key={p.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
              <td className="p-4 pl-6 text-sm text-slate-500 font-medium whitespace-nowrap">{new Date(p.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</td>
              <td className="p-4 text-sm font-semibold text-slate-800">{p.studentName}</td>
              <td className="p-4 text-sm text-slate-600 font-medium">{p.description}</td>
              <td className="p-4 text-sm font-bold text-slate-700 whitespace-nowrap">{naira(p.amountKobo)}</td>
              <td className="p-4 text-sm text-slate-600 font-medium">{p.method ? METHOD_LABELS[p.method] ?? p.method : "—"}</td>
              <td className="p-4"><Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge></td>
              <td className="p-4 pr-6 text-xs text-slate-500 font-mono">{p.reference}</td>
            </tr>
          ))}
        </Table>
      </Panel>
    </div>
  );
}

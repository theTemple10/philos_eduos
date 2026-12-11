"use client";

/**
 * A parent's fees (/api/payments, children scope): what each child owes,
 * paying online through Paystack, and what has been paid. Paystack sends
 * the parent back to /dashboard?reference=…; we confirm that payment once
 * and then drop the reference from the address bar.
 */
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CreditCard, Loader2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { apiPost } from "@/lib/api/client";
import { PAYMENT_ACTIONS, type PaymentOutcome } from "@/lib/payments/actions";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Badge, Loading, Panel, Table, formatDate } from "@/components/school-admin/kit";
import { METHOD_LABELS, isOverdue, naira, owed, type Invoice, type Payment } from "@/components/finance/money";

const OUTCOME: Record<PaymentOutcome, { tone: "green" | "amber" | "red" | "slate"; text: string }> = {
  paid: { tone: "green", text: "Payment received. Thank you." },
  "already-paid": { tone: "green", text: "This payment was already received. Thank you." },
  pending: { tone: "amber", text: "Paystack hasn't confirmed this payment yet. If you were charged, it will show here shortly." },
  failed: { tone: "red", text: "The payment didn't go through. You can try again." },
  "needs-review": { tone: "amber", text: "We received a payment that doesn't match the invoice. The bursary will check it and contact you." },
  unknown: { tone: "slate", text: "We couldn't find that payment." },
};

export default function FeesView({ returnReference }: { returnReference: string | null }) {
  const invoices = useApi<Invoice[]>("/api/payments", { section: "invoices" });
  const payments = useApi<Payment[]>("/api/payments");
  const [outcome, setOutcome] = useState<PaymentOutcome | null>(null);
  const [checking, setChecking] = useState(Boolean(returnReference));
  const [paying, setPaying] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const verified = useRef(false);
  const { refetch: refetchInvoices } = invoices;
  const { refetch: refetchPayments } = payments;

  useEffect(() => {
    if (!returnReference || verified.current) return;
    verified.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    apiPost<{ outcome: PaymentOutcome }>("/api/payments", { action: PAYMENT_ACTIONS.verifyPayment, reference: returnReference })
      .then((r) => setOutcome(r.outcome))
      .catch((err) => setProblem(err instanceof Error ? err.message : "We couldn't confirm the payment. Please check again shortly."))
      .finally(() => {
        setChecking(false);
        refetchInvoices();
        refetchPayments();
      });
  }, [returnReference, refetchInvoices, refetchPayments]);

  const pay = async (invoice: Invoice) => {
    setPaying(invoice.id);
    setProblem(null);
    try {
      const { authorizationUrl } = await apiPost<{ authorizationUrl: string }>("/api/payments", { action: PAYMENT_ACTIONS.initializePayment, invoiceId: invoice.id });
      window.location.assign(authorizationUrl);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Couldn't start the payment.");
      setPaying(null);
    }
  };

  const open = (invoices.data ?? []).filter((i) => owed(i) > 0);
  const totalOwed = open.reduce((n, i) => n + owed(i), 0);
  const received = (payments.data ?? []).filter((p) => p.status === "completed");

  return (
    <div className="space-y-6">
      {checking && <p className="text-sm font-medium text-slate-600 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Confirming your payment with Paystack…</p>}
      {outcome && (
        <div role="status" className={`rounded-xl border px-4 py-3 text-sm font-medium ${OUTCOME[outcome].tone === "green" ? "border-green-200 bg-green-50 text-green-800" : OUTCOME[outcome].tone === "red" ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
          {OUTCOME[outcome].text}
        </div>
      )}
      {problem && <p role="alert" className="text-sm text-red-600 font-medium">{problem}</p>}

      <div>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="text-base font-bold text-slate-800">To pay</h3>
          {open.length > 0 && <p className="text-sm font-medium text-slate-600">Total: <b className="text-slate-900">{naira(totalOwed)}</b></p>}
        </div>
        {invoices.error && <p role="alert" className="text-sm text-red-600 font-medium">{invoices.error}</p>}
        {!invoices.data && !invoices.error && <Loading what="fees" />}
        {invoices.data && open.length === 0 && (
          <Panel><CardContent className="p-6 text-sm font-medium text-slate-600 flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-green-600" /> Nothing to pay right now.</CardContent></Panel>
        )}
        <div className="space-y-3">
          {open.map((i) => (
            <Panel key={i.id}>
              <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-slate-800">{i.title} <span className="font-medium text-slate-500">· {i.studentName}</span></p>
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    Due {formatDate(i.dueOn)} {isOverdue(i) && <Badge tone="red">overdue</Badge>}
                    {i.paidAmountKobo > 0 && ` · ${naira(i.paidAmountKobo)} of ${naira(i.amountKobo)} paid`}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-lg font-extrabold text-slate-900">{naira(owed(i))}</span>
                  <Button disabled={paying !== null} onClick={() => pay(i)} className="bg-slate-900 hover:bg-slate-800 text-white gap-2 font-semibold rounded-xl">
                    {paying === i.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />} Pay online
                  </Button>
                </div>
              </CardContent>
            </Panel>
          ))}
        </div>
        {open.length > 0 && <p className="text-xs text-slate-500 mt-2">You pay securely on Paystack (card, bank transfer or USSD). If you paid at the bank or in cash, the bursary records it and it shows here.</p>}
      </div>

      <div>
        <h3 className="text-base font-bold text-slate-800 mb-3">Paid</h3>
        <Panel>
          <Table head={["Date", "Child", "For", "Amount", "How"]} empty={payments.data && received.length === 0 ? "No payments yet." : undefined}>
            {received.map((p) => (
              <tr key={p.id} className="border-b border-slate-50">
                <td className="p-4 pl-6 text-sm text-slate-500 font-medium whitespace-nowrap">{formatDate(p.createdAt)}</td>
                <td className="p-4 text-sm font-semibold text-slate-800">{p.studentName}</td>
                <td className="p-4 text-sm text-slate-600">{p.description}</td>
                <td className="p-4 text-sm font-bold text-slate-800 whitespace-nowrap">{naira(p.amountKobo)}</td>
                <td className="p-4 pr-6 text-sm text-slate-600">{p.method ? METHOD_LABELS[p.method] ?? p.method : "—"}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      </div>
    </div>
  );
}

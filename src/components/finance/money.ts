/** Naira amounts for the fee screens. The API counts in kobo (integers). */

export const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: kobo % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "150,000" or "150000.50" → kobo; null if it isn't a positive amount with at most 2 decimals. */
export function toKobo(input: string): number | null {
  const clean = input.replace(/[,\s₦]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const kobo = Math.round(Number(clean) * 100);
  return kobo > 0 ? kobo : null;
}

/** For prefilling an input: 1500050 → "15000.50". */
export const koboToInput = (kobo: number) => (kobo % 100 ? (kobo / 100).toFixed(2) : String(kobo / 100));

export type FeeSchedule = {
  id: string;
  title: string;
  amountKobo: number;
  termId: string;
  termNumber: number;
  sessionName: string;
  classId: string | null;
  className: string | null;
  dueOn: string;
  active: boolean;
  invoiceCount: number;
};

export type Invoice = {
  id: string;
  studentId: string;
  studentName: string;
  feeScheduleId: string | null;
  termId: string | null;
  title: string;
  amountKobo: number;
  paidAmountKobo: number;
  dueOn: string;
  status: "pending" | "partial" | "paid" | "cancelled";
  createdAt: string;
};

export type Payment = {
  id: string;
  studentId: string;
  studentName: string;
  invoiceId: string | null;
  amountKobo: number;
  description: string;
  status: "pending" | "completed" | "failed" | "needs_review";
  method: string | null;
  reference: string;
  createdAt: string;
};

const today = () => new Date().toISOString().slice(0, 10);
export const isOverdue = (i: Invoice) => (i.status === "pending" || i.status === "partial") && i.dueOn < today();
export const owed = (i: Invoice) => (i.status === "cancelled" ? 0 : i.amountKobo - i.paidAmountKobo);

export const METHOD_LABELS: Record<string, string> = {
  paystack: "Paystack",
  cash: "Cash",
  bank_transfer: "Bank transfer",
  pos: "POS",
  cheque: "Cheque",
};

export { termLabel } from "@/lib/school/assessment";

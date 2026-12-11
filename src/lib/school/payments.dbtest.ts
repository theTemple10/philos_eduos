/**
 * M2 step 2b, group 4 (#15): fees, invoices and Paystack settlement against
 * a real v2 database. Run with `npm run test:db`. Paystack is a fake that
 * answers from a table of transactions (no network).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { freshDatabase, seed } from "./test-db.ts";
import { rows, type Db, type Result } from "./common.ts";
import type { PaystackTransaction } from "../payments/rules.ts";
import {
  PaystackUnavailableError,
  cancelInvoice,
  confirmPayment,
  createFeeSchedule,
  createInvoice,
  deleteFeeSchedule,
  generateInvoices,
  listFeeSchedules,
  listInvoices,
  listPayments,
  paymentByReference,
  recordPayment,
  startPayment,
  updateFeeSchedule,
  verifyPayment,
  type Paystack,
} from "./payments.ts";

let db: Db;
let close: () => Promise<void>;
let s: Awaited<ReturnType<typeof seed>>;
let term1: string;
let betaTerm: string;

/** Fake Paystack: `charged` holds what Paystack would report per reference. */
const charged = new Map<string, Omit<PaystackTransaction, "reference">>();
let down = false;
const initialized: { reference: string; amountKobo: number; email: string }[] = [];
const paystack: Paystack = {
  async initialize(input) {
    if (down) throw new PaystackUnavailableError("down");
    initialized.push(input);
    return { authorizationUrl: `https://checkout.example/${input.reference}` };
  },
  async verify(reference) {
    if (down) throw new PaystackUnavailableError("down");
    const txn = charged.get(reference);
    return txn ? { reference, ...txn } : null;
  },
};
const CALLBACK = "https://school.example/dashboard";

before(async () => {
  ({ db, close } = await freshDatabase());
  s = await seed(db);
  [{ id: term1 }] = await rows<{ id: string }>(db, sql`insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
    values (${s.alpha}, ${s.session}, 1, '2026-09-07', '2026-12-18', true) returning id`);
  const [{ id: betaSession }] = await rows<{ id: string }>(db, sql`insert into academic_sessions (school_id, name, starts_on, ends_on, is_current)
    values (${s.beta}, '2026/2027', '2026-09-01', '2027-07-31', false) returning id`);
  [{ id: betaTerm }] = await rows<{ id: string }>(db, sql`insert into terms (school_id, session_id, number, starts_on, ends_on, is_current)
    values (${s.beta}, ${betaSession}, 1, '2026-09-07', '2026-12-18', false) returning id`);
});
after(() => close());

const data = <T>(r: Result<T>): T => {
  if (!r.ok) assert.fail(`expected success, got ${r.status}: ${r.error}`);
  return r.data;
};
const status = <T>(r: Result<T>) => (r.ok ? 200 : r.status);

async function schedule(title: string, amountKobo: number, classId?: string) {
  return data(await createFeeSchedule(db, s.bursar, { title, amountKobo, termId: term1, dueOn: "2026-10-01", classId }));
}

async function invoiceFor(studentId: string, feeScheduleId: string) {
  const [row] = await rows<{ id: string; amountKobo: number; paidAmountKobo: number; status: string }>(db, sql`
    select id, amount_kobo as "amountKobo", paid_amount_kobo as "paidAmountKobo", status
      from invoices where student_id = ${studentId} and fee_schedule_id = ${feeScheduleId} and status <> 'cancelled'`);
  return row;
}

async function paymentStatus(reference: string) {
  const [row] = await rows<{ status: string }>(db, sql`select status from payments where reference = ${reference}`);
  return row?.status;
}

// ---------------------------------------------------------------- fee schedules

test("fee schedules: bursar creates and edits; bad input and other schools are refused", async () => {
  const fee = await schedule("Tuition", 15_000_000, s.jss1);
  assert.equal(fee.className, "JSS 1 Gold");
  assert.equal(fee.termNumber, 1);
  assert.equal(fee.invoiceCount, 0);

  assert.equal(status(await createFeeSchedule(db, s.bursar, { title: "Free", amountKobo: 0, termId: term1, dueOn: "2026-10-01" })), 400);
  assert.equal(status(await createFeeSchedule(db, s.bursar, { title: "Half", amountKobo: 10.5, termId: term1, dueOn: "2026-10-01" })), 400);
  assert.equal(status(await createFeeSchedule(db, s.bursar, { title: "No date", amountKobo: 100, termId: term1 })), 400);
  assert.equal(status(await createFeeSchedule(db, s.bursar, { title: "Beta term", amountKobo: 100, termId: betaTerm, dueOn: "2026-10-01" })), 404);
  assert.equal(status(await createFeeSchedule(db, s.bursar, { title: "Beta class", amountKobo: 100, termId: term1, dueOn: "2026-10-01", classId: s.betaClass })), 404);

  const edited = data(await updateFeeSchedule(db, s.bursar, { id: fee.id, amountKobo: 16_000_000, classId: null }));
  assert.equal(edited.amountKobo, 16_000_000);
  assert.equal(edited.classId, null);
  assert.equal(status(await updateFeeSchedule(db, s.betaAdmin, { id: fee.id, title: "Hijack" })), 404);
  assert.equal(status(await updateFeeSchedule(db, s.bursar, { id: fee.id })), 400);

  assert.ok((await listFeeSchedules(db, s.admin)).some((f) => f.id === fee.id));
  assert.equal((await listFeeSchedules(db, s.betaAdmin)).length, 0);

  const [audited] = await rows(db, sql`select 1 from audit_log where action = 'fees.schedule_updated' and target_id = ${fee.id}`);
  assert.ok(audited);
});

test("fee schedules: deleting is refused once invoices exist", async () => {
  const spare = await schedule("Spare", 5_000);
  assert.equal(data(await deleteFeeSchedule(db, s.bursar, spare.id)).id, spare.id);
  assert.equal(status(await deleteFeeSchedule(db, s.bursar, spare.id)), 404);

  const used = await schedule("Used", 5_000);
  data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: used.id }));
  assert.equal(status(await deleteFeeSchedule(db, s.bursar, used.id)), 409);
  assert.equal(status(await deleteFeeSchedule(db, s.bursar, "not-an-id")), 400);
});

// ---------------------------------------------------------------- invoices

test("invoices: generation follows the class, skips repeats, and stays in the school", async () => {
  const jss1Fee = await schedule("Lab fee", 2_000_000, s.jss1);
  assert.equal(data(await generateInvoices(db, s.bursar, { feeScheduleId: jss1Fee.id })).created, 1);
  assert.equal(data(await generateInvoices(db, s.bursar, { feeScheduleId: jss1Fee.id })).created, 0);
  assert.equal(status(await generateInvoices(db, s.bursar, { feeScheduleId: jss1Fee.id, classId: s.jss2 })), 400);
  assert.ok(await invoiceFor(s.ada, jss1Fee.id));
  assert.equal(await invoiceFor(s.bayo, jss1Fee.id), undefined);

  const everyone = await schedule("PTA levy", 500_000);
  assert.equal(data(await generateInvoices(db, s.bursar, { feeScheduleId: everyone.id })).created, 2);
  assert.equal(status(await createInvoice(db, s.bursar, { studentId: s.bayo, feeScheduleId: everyone.id })), 409);
  assert.equal(status(await createInvoice(db, s.bursar, { studentId: s.betaStudent, feeScheduleId: everyone.id })), 404);
  assert.equal(status(await generateInvoices(db, s.betaAdmin, { feeScheduleId: everyone.id })), 404);

  data(await updateFeeSchedule(db, s.bursar, { id: everyone.id, active: false }));
  assert.equal(status(await generateInvoices(db, s.bursar, { feeScheduleId: everyone.id })), 409);
});

test("invoices: a parent sees only their children's; the school sees all", async () => {
  const fee = await schedule("Sports", 300_000);
  data(await generateInvoices(db, s.bursar, { feeScheduleId: fee.id }));

  const parentView = await listInvoices(db, s.parent, "children");
  assert.ok(parentView.length > 0);
  assert.ok(parentView.every((i) => i.studentId === s.ada));
  const schoolView = await listInvoices(db, s.bursar, "school");
  assert.ok(schoolView.some((i) => i.studentId === s.bayo));
  assert.equal((await listInvoices(db, s.betaAdmin, "school")).length, 0);
});

// ---------------------------------------------------------------- paying

test("starting a payment: parent pays what is owed for their own child only", async () => {
  const fee = await schedule("Books", 1_200_000);
  data(await generateInvoices(db, s.bursar, { feeScheduleId: fee.id }));
  const adaInvoice = await invoiceFor(s.ada, fee.id);
  const bayoInvoice = await invoiceFor(s.bayo, fee.id);

  const started = data(await startPayment(db, s.parent, "children", { invoiceId: adaInvoice.id }, paystack, CALLBACK));
  assert.match(started.reference, /^PE-\d+-[0-9A-F]{18}$/);
  assert.equal(started.authorizationUrl, `https://checkout.example/${started.reference}`);
  assert.equal(initialized.at(-1)!.amountKobo, 1_200_000);
  assert.equal(initialized.at(-1)!.email, s.parent.email);
  assert.equal(await paymentStatus(started.reference), "pending");

  assert.equal(status(await startPayment(db, s.parent, "children", { invoiceId: bayoInvoice.id }, paystack, CALLBACK)), 404);
  assert.equal(status(await startPayment(db, s.parent, "children", {}, paystack, CALLBACK)), 400);

  down = true;
  const failed = await startPayment(db, s.parent, "children", { invoiceId: adaInvoice.id }, paystack, CALLBACK);
  down = false;
  assert.equal(status(failed), 502);
  // The abandoned attempt is recorded as failed; the earlier one is still pending.
  const attempts = (await listPayments(db, s.parent, "children")).filter((p) => p.invoiceId === adaInvoice.id);
  assert.deepEqual(attempts.map((p) => p.status).sort(), ["failed", "pending"]);
});

test("settlement: applied exactly once however many callers race", async () => {
  const fee = await schedule("Uniform", 800_000);
  const invoice = data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  const { reference } = data(await startPayment(db, s.parent, "children", { invoiceId: invoice.id }, paystack, CALLBACK));

  assert.equal(data(await confirmPayment(db, reference, paystack)), "pending"); // not charged yet
  charged.set(reference, { status: "success", amount: 800_000, currency: "NGN" });

  const outcomes = await Promise.all(Array.from({ length: 6 }, () => confirmPayment(db, reference, paystack)));
  const counted = outcomes.map(data);
  assert.equal(counted.filter((o) => o === "paid").length, 1);
  assert.equal(counted.filter((o) => o === "already-paid").length, 5);

  const after = await invoiceFor(s.ada, fee.id);
  assert.equal(after.paidAmountKobo, 800_000);
  assert.equal(after.status, "paid");
  assert.equal(await paymentStatus(reference), "completed");
  assert.equal(status(await startPayment(db, s.parent, "children", { invoiceId: invoice.id }, paystack, CALLBACK)), 409);
});

test("settlement: a wrong amount, a failure or an outage never touches the invoice", async () => {
  const fee = await schedule("Excursion", 400_000);
  const invoice = data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  const start = async () => data(await startPayment(db, s.parent, "children", { invoiceId: invoice.id }, paystack, CALLBACK)).reference;

  const short = await start();
  charged.set(short, { status: "success", amount: 100, currency: "NGN" });
  assert.equal(data(await confirmPayment(db, short, paystack)), "needs-review");
  const [flag] = await rows(db, sql`select 1 from audit_log where action = 'payments.needs_review' and details->>'reference' = ${short}`);
  assert.ok(flag);

  const declined = await start();
  charged.set(declined, { status: "failed", amount: 400_000, currency: "NGN" });
  assert.equal(data(await confirmPayment(db, declined, paystack)), "failed");
  assert.equal(data(await confirmPayment(db, declined, paystack)), "failed");

  const offline = await start();
  charged.set(offline, { status: "success", amount: 400_000, currency: "NGN" });
  down = true;
  assert.equal(status(await confirmPayment(db, offline, paystack)), 503);
  down = false;
  assert.equal(await paymentStatus(offline), "pending");

  const untouched = await invoiceFor(s.ada, fee.id);
  assert.equal(untouched.paidAmountKobo, 0);
  assert.equal(untouched.status, "pending");

  assert.equal(data(await confirmPayment(db, offline, paystack)), "paid"); // Paystack's retry succeeds
  assert.equal((await invoiceFor(s.ada, fee.id)).status, "paid");
});

test("settlement: a second payment for an already-paid invoice is flagged, not applied", async () => {
  const fee = await schedule("Exam fee", 600_000);
  const invoice = data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  // Two tabs: both start a payment for the full amount, and both are charged.
  const first = data(await startPayment(db, s.parent, "children", { invoiceId: invoice.id }, paystack, CALLBACK)).reference;
  const second = data(await startPayment(db, s.parent, "children", { invoiceId: invoice.id }, paystack, CALLBACK)).reference;
  charged.set(first, { status: "success", amount: 600_000, currency: "NGN" });
  charged.set(second, { status: "success", amount: 600_000, currency: "NGN" });

  assert.equal(data(await confirmPayment(db, first, paystack)), "paid");
  assert.equal(data(await confirmPayment(db, second, paystack)), "needs-review");
  const after = await invoiceFor(s.ada, fee.id);
  assert.equal(after.paidAmountKobo, 600_000);
  assert.equal(after.status, "paid");
});

test("verifying: only payments the caller can see; unknown references say so", async () => {
  const fee = await schedule("Club dues", 50_000);
  const invoice = data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  const { reference } = data(await startPayment(db, s.parent, "children", { invoiceId: invoice.id }, paystack, CALLBACK));
  charged.set(reference, { status: "success", amount: 50_000, currency: "NGN" });

  assert.equal(data(await verifyPayment(db, s.betaAdmin, "school", { reference }, paystack)).outcome, "unknown");
  assert.equal(await paymentStatus(reference), "pending");
  assert.equal(await paymentByReference(db, s.betaAdmin, "school", reference), null);

  assert.equal(data(await verifyPayment(db, s.parent, "children", { reference }, paystack)).outcome, "paid");
  assert.equal(data(await verifyPayment(db, s.bursar, "school", { reference }, paystack)).outcome, "already-paid");
  assert.equal((await paymentByReference(db, s.parent, "children", reference))?.status, "completed");

  assert.equal(data(await confirmPayment(db, "PE-0-NOTOURS", paystack)), "unknown");
  assert.equal(status(await verifyPayment(db, s.parent, "children", {}, paystack)), 400);
});

// ---------------------------------------------------------------- recorded by the bursar

test("recorded payments: cash and transfers settle the invoice in parts, never beyond what is owed", async () => {
  const fee = await schedule("Uniform", 3_000_000);
  data(await createInvoice(db, s.bursar, { studentId: s.bayo, feeScheduleId: fee.id }));
  const inv = await invoiceFor(s.bayo, fee.id);

  const first = data(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 1_000_000, method: "bank_transfer", receipt: "GTB-7781" }));
  assert.equal(first.status, "completed");
  assert.equal(first.method, "bank_transfer");
  assert.equal(first.description, "Uniform (bank transfer, GTB-7781)");
  let now = await invoiceFor(s.bayo, fee.id);
  assert.deepEqual([now.status, now.paidAmountKobo], ["partial", 1_000_000]);

  assert.equal(status(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 2_000_001, method: "cash" })), 409);
  data(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 2_000_000, method: "cash" }));
  now = await invoiceFor(s.bayo, fee.id);
  assert.deepEqual([now.status, now.paidAmountKobo], ["paid", 3_000_000]);
  assert.equal(status(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 1, method: "cash" })), 409);

  const recorded = await rows<{ action: string }>(db, sql`select action from audit_log where action = 'payments.recorded' and details->>'invoiceId' = ${inv.id}`);
  assert.equal(recorded.length, 2);
});

test("recorded payments: bad input, cancelled invoices and other schools are refused", async () => {
  const fee = await schedule("Excursion", 500_000);
  data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  const inv = await invoiceFor(s.ada, fee.id);

  assert.equal(status(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 100, method: "barter" })), 400);
  assert.equal(status(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 0, method: "cash" })), 400);
  assert.equal(status(await recordPayment(db, s.bursar, { invoiceId: inv.id, method: "cash" })), 400);
  assert.equal(status(await recordPayment(db, s.betaAdmin, { invoiceId: inv.id, amountKobo: 100, method: "cash" })), 404);

  data(await cancelInvoice(db, s.bursar, { invoiceId: inv.id, reason: "Trip called off" }));
  assert.equal(status(await recordPayment(db, s.bursar, { invoiceId: inv.id, amountKobo: 100, method: "cash" })), 409);
});

test("cancelling: only unpaid invoices, audited, and the fee can be invoiced again", async () => {
  const fee = await schedule("Club dues", 200_000);
  data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  const inv = await invoiceFor(s.ada, fee.id);

  assert.equal(status(await cancelInvoice(db, s.betaAdmin, { invoiceId: inv.id })), 404);
  const cancelled = data(await cancelInvoice(db, s.bursar, { invoiceId: inv.id, reason: "Wrong student" }));
  assert.equal(cancelled.status, "cancelled");
  assert.equal(status(await cancelInvoice(db, s.bursar, { invoiceId: inv.id })), 409);
  const [audited] = await rows<{ reason: string }>(db, sql`select details->>'reason' as reason from audit_log where action = 'invoices.cancelled' and target_id = ${inv.id}`);
  assert.equal(audited.reason, "Wrong student");

  // A fresh invoice for the same fee is allowed once the old one is cancelled.
  const again = data(await createInvoice(db, s.bursar, { studentId: s.ada, feeScheduleId: fee.id }));
  data(await recordPayment(db, s.bursar, { invoiceId: again.id, amountKobo: 50_000, method: "pos" }));
  assert.equal(status(await cancelInvoice(db, s.bursar, { invoiceId: again.id })), 409);
});

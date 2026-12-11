/**
 * Fees, invoices and Paystack payments (M2 step 2b, #15; settlement rules
 * from #6 and #17).
 *
 * - Fee schedules and invoices: `fees:manage` (school admin, bursar).
 * - Reading invoices and payments: `invoices:read` / `payments:read`, at the
 *   caller's scope (whole school, or a parent's own children).
 * - Starting a payment: `payments:make` (parents, for their own children).
 *
 * Paystack is passed in (see src/lib/payments/paystack.ts), so the tests run
 * offline. We never trust the browser or the webhook body for amounts: the
 * transaction is re-read from Paystack's verify endpoint and checked against
 * our own payment row (`decideSettlement`). Settling locks the payment and
 * its invoice, so a payment is applied exactly once however many callers
 * race, and a payment larger than what is still owed is flagged for review
 * instead of being applied.
 */
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { auditLog, feeSchedules, invoices, payments } from "../db/v2/schema.ts";
import type { Scope } from "../auth/permissions.ts";
import type { PaymentOutcome } from "../payments/actions.ts";
import { decideSettlement, type PaystackTransaction } from "../payments/rules.ts";
import { studentReach } from "./students.ts";
import { termInSchool } from "./terms.ts";
import {
  Invalid,
  asBody,
  currentSessionId,
  fail,
  notFound,
  ok,
  readDate,
  readOneOf,
  readText,
  readUuid,
  rows,
  run,
  type Actor,
  type Db,
  type Result,
} from "./common.ts";

export const CURRENCY = "NGN";

/** Largest single fee, in kobo (₦20m; the column is a 32-bit integer). */
const MAX_KOBO = 2_000_000_000;

// ---------------------------------------------------------------- Paystack

/** Paystack could not be reached or gave an unusable answer; try again later. */
export class PaystackUnavailableError extends Error {}

/** What the data layer needs from Paystack. The real one is in src/lib/payments/paystack.ts. */
export interface Paystack {
  /** Start a checkout. Returns the URL to send the payer to. Throws PaystackUnavailableError. */
  initialize(input: {
    email: string;
    amountKobo: number;
    currency: string;
    reference: string;
    callbackUrl: string;
    metadata: Record<string, string>;
  }): Promise<{ authorizationUrl: string }>;
  /** The transaction's current state; null if Paystack has never seen the reference. Throws PaystackUnavailableError. */
  verify(reference: string): Promise<PaystackTransaction | null>;
}

/** Unguessable payment reference (Paystack allows letters, digits, - . =). */
export function newReference(): string {
  return `PE-${Date.now()}-${randomBytes(9).toString("hex").toUpperCase()}`;
}

// ---------------------------------------------------------------- views

export type FeeScheduleView = {
  id: string;
  title: string;
  amountKobo: number;
  currency: string;
  termId: string;
  termNumber: number;
  sessionName: string;
  classId: string | null;
  className: string | null;
  dueOn: string;
  active: boolean;
  invoiceCount: number;
};

export type InvoiceView = {
  id: string;
  studentId: string;
  studentName: string;
  feeScheduleId: string | null;
  termId: string | null;
  title: string;
  amountKobo: number;
  paidAmountKobo: number;
  currency: string;
  dueOn: string;
  status: string;
  createdAt: string;
};

export type PaymentView = {
  id: string;
  studentId: string;
  studentName: string;
  invoiceId: string | null;
  amountKobo: number;
  currency: string;
  description: string;
  status: string;
  method: string | null;
  reference: string;
  createdAt: string;
};

const MESSAGES = {
  invoices_student_schedule_uq: "That student already has an invoice for this fee.",
  invoices_fee_schedule_id_fee_schedules_id_fk: "That fee schedule was not found.",
  fee_schedules_term_id_terms_id_fk: "That term was not found.",
};

function readKobo(body: Record<string, unknown>, key: string): number | undefined {
  const raw = body[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > MAX_KOBO) {
    throw new Invalid(`${key} must be a whole number of kobo, from 1 to ${MAX_KOBO}.`);
  }
  return raw;
}

async function audit(db: Db, actor: Actor | null, schoolId: string, action: string, targetType: string, targetId: string, details: object) {
  await db.insert(auditLog).values({
    schoolId,
    actorId: actor?.userId ?? null,
    actorEmail: actor?.email ?? null,
    action,
    targetType,
    targetId,
    details,
  });
}

// ---------------------------------------------------------------- fee schedules

const SCHEDULE_SELECT = sql`
  select f.id, f.title, f.amount_kobo as "amountKobo", f.currency, f.term_id as "termId",
         t.number as "termNumber", a.name as "sessionName",
         f.class_id as "classId", c.name as "className", f.due_on as "dueOn", f.active,
         (select count(*)::int from invoices i where i.fee_schedule_id = f.id and i.status <> 'cancelled') as "invoiceCount"
    from fee_schedules f
    join terms t on t.id = f.term_id
    join academic_sessions a on a.id = t.session_id
    left join classes c on c.id = f.class_id`;

export async function listFeeSchedules(db: Db, actor: Actor): Promise<FeeScheduleView[]> {
  return rows<FeeScheduleView>(db, sql`${SCHEDULE_SELECT} where f.school_id = ${actor.schoolId} order by f.due_on desc, f.title`);
}

async function scheduleInSchool(db: Db, schoolId: string, id: string): Promise<FeeScheduleView | null> {
  const [row] = await rows<FeeScheduleView>(db, sql`${SCHEDULE_SELECT} where f.id = ${id} and f.school_id = ${schoolId}`);
  return row ?? null;
}

async function classInSchool(db: Db, schoolId: string, id: string): Promise<{ id: string; name: string } | null> {
  const [row] = await rows<{ id: string; name: string }>(db, sql`select id, name from classes where id = ${id} and school_id = ${schoolId}`);
  return row ?? null;
}

/** Body: { title, amountKobo, termId, dueOn, classId? } (no classId = every class). */
export async function createFeeSchedule(db: Db, actor: Actor, input: unknown): Promise<Result<FeeScheduleView>> {
  return run(async () => {
    const body = asBody(input);
    const title = readText(body, "title", { required: true, max: 120 })!;
    const amountKobo = readKobo(body, "amountKobo");
    if (amountKobo === undefined) throw new Invalid("amountKobo is required.");
    const termId = readUuid(body, "termId", { required: true })!;
    const dueOn = readDate(body, "dueOn");
    if (!dueOn) throw new Invalid("dueOn is required.");
    const classId = readUuid(body, "classId", { nullable: true }) ?? null;

    if (!(await termInSchool(db, actor.schoolId, termId))) return notFound("That term");
    if (classId && !(await classInSchool(db, actor.schoolId, classId))) return notFound("That class");

    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(feeSchedules)
        .values({ schoolId: actor.schoolId, termId, classId, title, amountKobo, currency: CURRENCY, dueOn })
        .returning({ id: feeSchedules.id });
      await audit(tx, actor, actor.schoolId, "fees.schedule_created", "fee_schedule", row.id, { title, amountKobo, termId, classId });
      return row.id;
    });
    return ok((await scheduleInSchool(db, actor.schoolId, id))!);
  }, MESSAGES);
}

/**
 * Body: { id, title?, amountKobo?, termId?, dueOn?, classId?, active? }.
 * Invoices already issued keep the amount they were issued with.
 */
export async function updateFeeSchedule(db: Db, actor: Actor, input: unknown): Promise<Result<FeeScheduleView>> {
  return run(async () => {
    const body = asBody(input);
    const id = readUuid(body, "id", { required: true })!;
    const existing = await scheduleInSchool(db, actor.schoolId, id);
    if (!existing) return notFound("That fee schedule");

    const changes: Partial<typeof feeSchedules.$inferInsert> = {};
    const title = readText(body, "title", { max: 120 });
    if (title) changes.title = title;
    const amountKobo = readKobo(body, "amountKobo");
    if (amountKobo !== undefined) changes.amountKobo = amountKobo;
    const termId = readUuid(body, "termId");
    if (termId) {
      if (!(await termInSchool(db, actor.schoolId, termId))) return notFound("That term");
      changes.termId = termId;
    }
    const dueOn = readDate(body, "dueOn");
    if (dueOn) changes.dueOn = dueOn;
    const classId = readUuid(body, "classId", { nullable: true });
    if (classId !== undefined) {
      if (classId && !(await classInSchool(db, actor.schoolId, classId))) return notFound("That class");
      changes.classId = classId;
    }
    if (body.active !== undefined) {
      if (typeof body.active !== "boolean") throw new Invalid("active must be true or false.");
      changes.active = body.active;
    }
    if (Object.keys(changes).length === 0) throw new Invalid("Nothing to update.");

    await db.transaction(async (tx) => {
      await tx.update(feeSchedules).set(changes).where(sql`id = ${id} and school_id = ${actor.schoolId}`);
      await audit(tx, actor, actor.schoolId, "fees.schedule_updated", "fee_schedule", id, { title: existing.title, changes });
    });
    return ok((await scheduleInSchool(db, actor.schoolId, id))!);
  }, MESSAGES);
}

/** Refused once invoices exist: deactivate the schedule instead, so the fee history stays readable. */
export async function deleteFeeSchedule(db: Db, actor: Actor, id: string | null): Promise<Result<{ id: string }>> {
  return run(async () => {
    const scheduleId = readUuid({ id }, "id", { required: true })!;
    const existing = await scheduleInSchool(db, actor.schoolId, scheduleId);
    if (!existing) return notFound("That fee schedule");
    const [used] = await rows(db, sql`select 1 from invoices where fee_schedule_id = ${scheduleId} limit 1`);
    if (used) return fail(409, "Invoices have been issued for this fee, so it can't be deleted. Mark it inactive instead.");
    await db.transaction(async (tx) => {
      await tx.delete(feeSchedules).where(sql`id = ${scheduleId} and school_id = ${actor.schoolId}`);
      await audit(tx, actor, actor.schoolId, "fees.schedule_deleted", "fee_schedule", scheduleId, { title: existing.title });
    });
    return ok({ id: scheduleId });
  });
}

// ---------------------------------------------------------------- invoices

const INVOICE_SELECT = sql`
  select i.id, i.student_id as "studentId", s.first_name || ' ' || s.last_name as "studentName",
         i.fee_schedule_id as "feeScheduleId", i.term_id as "termId", i.title,
         i.amount_kobo as "amountKobo", i.paid_amount_kobo as "paidAmountKobo", i.currency,
         i.due_on as "dueOn", i.status, i.created_at as "createdAt"
    from invoices i join students s on s.id = i.student_id`;

/** Invoices for the students the caller reaches (whole school, or their children). */
export async function listInvoices(db: Db, actor: Actor, scope: Scope): Promise<InvoiceView[]> {
  return rows<InvoiceView>(db, sql`${INVOICE_SELECT}
    where i.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}
    order by i.due_on desc, s.last_name, s.first_name`);
}

/** Body: { studentId, feeScheduleId }. One invoice per student and fee (cancelled ones aside). */
export async function createInvoice(db: Db, actor: Actor, input: unknown): Promise<Result<InvoiceView>> {
  return run(async () => {
    const body = asBody(input);
    const studentId = readUuid(body, "studentId", { required: true })!;
    const feeScheduleId = readUuid(body, "feeScheduleId", { required: true })!;
    const schedule = await scheduleInSchool(db, actor.schoolId, feeScheduleId);
    if (!schedule) return notFound("That fee schedule");
    if (!schedule.active) return fail(409, "That fee schedule is inactive.");
    const [student] = await rows(db, sql`select 1 from students where id = ${studentId} and school_id = ${actor.schoolId}`);
    if (!student) return notFound("That student");

    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(invoices)
        .values({
          schoolId: actor.schoolId, studentId, feeScheduleId, termId: schedule.termId,
          title: schedule.title, amountKobo: schedule.amountKobo, currency: schedule.currency, dueOn: schedule.dueOn,
        })
        .returning({ id: invoices.id });
      await audit(tx, actor, actor.schoolId, "invoices.created", "invoice", row.id, { studentId, feeScheduleId, amountKobo: schedule.amountKobo });
      return row.id;
    });
    const [view] = await rows<InvoiceView>(db, sql`${INVOICE_SELECT} where i.id = ${id}`);
    return ok(view);
  }, MESSAGES);
}

/**
 * Body: { feeScheduleId, classId? }. Invoices every active student enrolled
 * this session in the class (the schedule's own class if it has one; every
 * class if neither names one). Students already invoiced are skipped, so
 * running it twice is harmless.
 */
export async function generateInvoices(db: Db, actor: Actor, input: unknown): Promise<Result<{ created: number }>> {
  return run(async () => {
    const body = asBody(input);
    const feeScheduleId = readUuid(body, "feeScheduleId", { required: true })!;
    const requested = readUuid(body, "classId", { nullable: true }) ?? null;
    const schedule = await scheduleInSchool(db, actor.schoolId, feeScheduleId);
    if (!schedule) return notFound("That fee schedule");
    if (!schedule.active) return fail(409, "That fee schedule is inactive.");
    if (schedule.classId && requested && requested !== schedule.classId) {
      return fail(400, `This fee is for ${schedule.className} only.`);
    }
    const classId = schedule.classId ?? requested;
    if (classId && !(await classInSchool(db, actor.schoolId, classId))) return notFound("That class");
    const sessionId = await currentSessionId(db, actor.schoolId);
    if (!sessionId) return fail(409, "Set the current academic session first.");

    const created = await db.transaction(async (tx) => {
      const inserted = await rows<{ id: string }>(tx, sql`
        insert into invoices (school_id, student_id, fee_schedule_id, term_id, title, amount_kobo, currency, due_on)
        select ${actor.schoolId}, s.id, ${feeScheduleId}, ${schedule.termId}, ${schedule.title},
               ${schedule.amountKobo}, ${schedule.currency}, ${schedule.dueOn}
          from students s
          join enrollments e on e.student_id = s.id and e.session_id = ${sessionId}
         where s.school_id = ${actor.schoolId} and s.status = 'active'
           ${classId ? sql`and e.class_id = ${classId}` : sql``}
           and not exists (select 1 from invoices x
                            where x.student_id = s.id and x.fee_schedule_id = ${feeScheduleId} and x.status <> 'cancelled')
        on conflict do nothing
        returning id`);
      if (inserted.length > 0) {
        await audit(tx, actor, actor.schoolId, "invoices.generated", "fee_schedule", feeScheduleId, {
          title: schedule.title, classId, count: inserted.length,
        });
      }
      return inserted.length;
    });
    return ok({ created });
  }, MESSAGES);
}

// ---------------------------------------------------------------- payments

const PAYMENT_SELECT = sql`
  select p.id, p.student_id as "studentId", s.first_name || ' ' || s.last_name as "studentName",
         p.invoice_id as "invoiceId", p.amount_kobo as "amountKobo", p.currency, p.description,
         p.status, p.method, p.reference, p.created_at as "createdAt"
    from payments p join students s on s.id = p.student_id`;

export async function listPayments(db: Db, actor: Actor, scope: Scope): Promise<PaymentView[]> {
  return rows<PaymentView>(db, sql`${PAYMENT_SELECT}
    where p.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}
    order by p.created_at desc`);
}

/** One payment by reference, or null if it doesn't exist or is out of the caller's reach. */
export async function paymentByReference(db: Db, actor: Actor, scope: Scope, reference: string): Promise<PaymentView | null> {
  const [row] = await rows<PaymentView>(db, sql`${PAYMENT_SELECT}
    where p.reference = ${reference} and p.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}`);
  return row ?? null;
}

/**
 * Body: { invoiceId }. Records a pending payment for what is still owed and
 * asks Paystack for a checkout URL. `callbackUrl` is where Paystack sends the
 * payer back (it appends ?reference=…).
 */
export async function startPayment(
  db: Db,
  actor: Actor,
  scope: Scope,
  input: unknown,
  paystack: Paystack,
  callbackUrl: string,
): Promise<Result<{ authorizationUrl: string; reference: string }>> {
  return run(async () => {
    const body = asBody(input);
    const invoiceId = readUuid(body, "invoiceId", { required: true })!;
    const [invoice] = await rows<InvoiceView>(db, sql`${INVOICE_SELECT}
      where i.id = ${invoiceId} and i.school_id = ${actor.schoolId} and ${studentReach(actor, scope)}`);
    // Out of reach looks the same as missing.
    if (!invoice) return notFound("That invoice");
    if (invoice.status === "paid" || invoice.status === "cancelled") return fail(409, "That invoice can't be paid.");
    const outstanding = invoice.amountKobo - invoice.paidAmountKobo;
    if (outstanding <= 0) return fail(409, "This invoice has no outstanding balance.");

    const reference = newReference();
    await db.insert(payments).values({
      schoolId: actor.schoolId,
      studentId: invoice.studentId,
      invoiceId,
      amountKobo: outstanding,
      currency: CURRENCY,
      description: `${invoice.title} for ${invoice.studentName}`,
      reference,
      initiatedBy: actor.userId,
    });

    try {
      const { authorizationUrl } = await paystack.initialize({
        email: actor.email ?? `${actor.userId}@philos-eduos.local`,
        amountKobo: outstanding,
        currency: CURRENCY,
        reference,
        callbackUrl,
        metadata: { invoiceId, schoolId: actor.schoolId },
      });
      return ok({ authorizationUrl, reference });
    } catch (err) {
      // No checkout page was handed out, so nothing can be charged on this reference.
      await db.execute(sql`update payments set status = 'failed' where reference = ${reference} and status = 'pending'`);
      if (err instanceof PaystackUnavailableError) {
        console.error("Paystack initialize failed", err.message);
        return fail(502, "Couldn't start the payment. Please try again.");
      }
      throw err;
    }
  });
}

type PaymentRow = {
  id: string;
  schoolId: string;
  invoiceId: string | null;
  status: string;
  amountKobo: number;
  currency: string;
  reference: string;
};

const PAYMENT_ROW = sql`select id, school_id as "schoolId", invoice_id as "invoiceId", status,
  amount_kobo as "amountKobo", currency, reference from payments`;

function outcomeOf(status: string): PaymentOutcome {
  switch (status) {
    case "completed": return "already-paid";
    case "failed": return "failed";
    case "needs_review": return "needs-review";
    default: return "pending";
  }
}

/**
 * Confirm one payment with Paystack and settle it if it's genuinely paid.
 * No caller check: the webhook (signed by Paystack) and verifyPayment (after
 * its own reach check) both end here. Safe to call any number of times,
 * concurrently. 503 when Paystack can't be reached, so the caller retries.
 */
export async function confirmPayment(db: Db, reference: string, paystack: Paystack): Promise<Result<PaymentOutcome>> {
  const [payment] = await rows<PaymentRow>(db, sql`${PAYMENT_ROW} where reference = ${reference}`);
  if (!payment) return ok("unknown");
  if (payment.status !== "pending") return ok(outcomeOf(payment.status));

  let txn: PaystackTransaction | null;
  try {
    txn = await paystack.verify(reference);
  } catch (err) {
    if (err instanceof PaystackUnavailableError) {
      console.error("Paystack verify unavailable", err.message);
      return fail(503, "We couldn't reach Paystack to confirm this payment. Please try again shortly.");
    }
    throw err;
  }
  if (!txn) return ok("pending");

  const decision = decideSettlement(payment, txn);
  switch (decision.kind) {
    case "already-settled":
      return ok("already-paid");
    case "wait":
      return ok("pending");
    case "mark-failed":
      await db.execute(sql`update payments set status = 'failed' where id = ${payment.id} and status = 'pending'`);
      return ok("failed");
    case "mismatch":
      // Money may have been taken, but not what we asked for. Leave the
      // invoice alone and flag the payment for the school.
      return ok(await flagForReview(db, payment, decision.reason));
    case "settle":
      return ok(await settle(db, payment));
  }
}

async function flagForReview(db: Db, payment: PaymentRow, reason: string): Promise<PaymentOutcome> {
  console.error("Paystack settlement needs review", { paymentId: payment.id, reference: payment.reference, reason });
  return db.transaction(async (tx) => {
    const flagged = await rows(tx, sql`update payments set status = 'needs_review'
      where id = ${payment.id} and status = 'pending' returning id`);
    if (flagged.length === 0) {
      const [now] = await rows<{ status: string }>(tx, sql`select status from payments where id = ${payment.id}`);
      return outcomeOf(now.status);
    }
    await audit(tx, null, payment.schoolId, "payments.needs_review", "payment", payment.id, { reference: payment.reference, reason });
    return "needs-review";
  });
}

/**
 * Apply a verified payment. The payment row, then its invoice, are locked
 * for the rest of the transaction, so of any number of concurrent callers
 * exactly one finds the payment pending and applies it. If the invoice no
 * longer owes at least this much (another payment got there first, or it
 * was cancelled), the payment is flagged for review rather than applied.
 */
async function settle(db: Db, payment: PaymentRow): Promise<PaymentOutcome> {
  const result = await db.transaction(async (tx) => {
    const [locked] = await rows<PaymentRow>(tx, sql`${PAYMENT_ROW} where id = ${payment.id} for update`);
    if (locked.status !== "pending") return { outcome: outcomeOf(locked.status) };

    if (locked.invoiceId) {
      const [inv] = await rows<{ amountKobo: number; paidAmountKobo: number; status: string }>(tx, sql`
        select amount_kobo as "amountKobo", paid_amount_kobo as "paidAmountKobo", status
          from invoices where id = ${locked.invoiceId} for update`);
      const owed = inv.amountKobo - inv.paidAmountKobo;
      if (inv.status === "cancelled" || locked.amountKobo > owed) {
        return { review: inv.status === "cancelled" ? "invoice was cancelled" : `payment ${locked.amountKobo} exceeds the ${owed} still owed` };
      }
      await tx.execute(sql`update invoices
        set paid_amount_kobo = paid_amount_kobo + ${locked.amountKobo},
            status = case when paid_amount_kobo + ${locked.amountKobo} >= amount_kobo then 'paid' else 'partial' end,
            reference = ${locked.reference}
        where id = ${locked.invoiceId}`);
    }
    await tx.execute(sql`update payments set status = 'completed', method = 'paystack' where id = ${locked.id}`);
    return { outcome: "paid" as const };
  });
  if ("review" in result) return flagForReview(db, payment, result.review!);
  return result.outcome;
}

/** Body: { reference }. For a payment the caller can see; "unknown" otherwise. */
export async function verifyPayment(
  db: Db,
  actor: Actor,
  scope: Scope,
  input: unknown,
  paystack: Paystack,
): Promise<Result<{ outcome: PaymentOutcome }>> {
  return run(async () => {
    const body = asBody(input);
    const reference = readText(body, "reference", { required: true, max: 100 })!;
    if (!(await paymentByReference(db, actor, scope, reference))) return ok({ outcome: "unknown" as const });
    const confirmed = await confirmPayment(db, reference, paystack);
    return confirmed.ok ? ok({ outcome: confirmed.data }) : confirmed;
  });
}

// ---------------------------------------------------------------- recorded by the bursar

/** Ways a payment reaches the school outside Paystack. */
export const OFFLINE_METHODS = ["cash", "bank_transfer", "pos", "cheque"] as const;
const METHOD_LABELS: Record<(typeof OFFLINE_METHODS)[number], string> = {
  cash: "cash",
  bank_transfer: "bank transfer",
  pos: "POS",
  cheque: "cheque",
};

type LockedInvoice = { id: string; studentId: string; title: string; amountKobo: number; paidAmountKobo: number; status: string };

async function lockInvoice(tx: Db, schoolId: string, id: string): Promise<LockedInvoice | null> {
  const [row] = await rows<LockedInvoice>(tx, sql`
    select id, student_id as "studentId", title, amount_kobo as "amountKobo",
           paid_amount_kobo as "paidAmountKobo", status
      from invoices where id = ${id} and school_id = ${schoolId} for update`);
  return row ?? null;
}

const naira = (kobo: number) => `\u20a6${(kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;

/**
 * Body: { invoiceId, amountKobo, method, receipt? }. Records money the
 * school received outside Paystack (cash, transfer, POS, cheque) against
 * an invoice: a completed payment, applied to the invoice at once.
 * `receipt` is the teller, transfer or receipt number, kept in the
 * description. Never more than is still owed. Audited.
 */
export async function recordPayment(db: Db, actor: Actor, input: unknown): Promise<Result<PaymentView>> {
  return run(async () => {
    const body = asBody(input);
    const invoiceId = readUuid(body, "invoiceId", { required: true })!;
    const amountKobo = readKobo(body, "amountKobo");
    if (amountKobo === undefined) throw new Invalid("amountKobo is required.");
    const method = readOneOf(body, "method", OFFLINE_METHODS);
    if (!method) throw new Invalid(`method must be one of: ${OFFLINE_METHODS.join(", ")}.`);
    const receipt = readText(body, "receipt", { nullable: true, max: 100 }) ?? null;

    const outcome = await db.transaction(async (tx): Promise<Result<string>> => {
      const inv = await lockInvoice(tx, actor.schoolId, invoiceId);
      if (!inv) return notFound("That invoice");
      if (inv.status === "cancelled") return fail(409, "That invoice is cancelled.");
      const owed = inv.amountKobo - inv.paidAmountKobo;
      if (owed === 0) return fail(409, "That invoice is already paid in full.");
      if (amountKobo > owed) return fail(409, `That's more than the ${naira(owed)} still owed on this invoice.`);

      const reference = newReference();
      const description = `${inv.title} (${METHOD_LABELS[method]}${receipt ? `, ${receipt}` : ""})`;
      const [payment] = await tx
        .insert(payments)
        .values({
          schoolId: actor.schoolId, studentId: inv.studentId, invoiceId, amountKobo, currency: CURRENCY,
          description, status: "completed", method, reference, initiatedBy: actor.userId,
        })
        .returning({ id: payments.id });
      await tx.execute(sql`update invoices
        set paid_amount_kobo = paid_amount_kobo + ${amountKobo},
            status = case when paid_amount_kobo + ${amountKobo} >= amount_kobo then 'paid' else 'partial' end,
            reference = ${reference}
        where id = ${invoiceId}`);
      await audit(tx, actor, actor.schoolId, "payments.recorded", "payment", payment.id, {
        invoiceId, studentId: inv.studentId, amountKobo, method, receipt,
      });
      return ok(payment.id);
    });
    if (!outcome.ok) return outcome;
    const [view] = await rows<PaymentView>(db, sql`${PAYMENT_SELECT} where p.id = ${outcome.data}`);
    return ok(view);
  }, MESSAGES);
}

/**
 * Body: { invoiceId, reason? }. Cancels an invoice issued in error. Refused
 * once any money has been paid against it (refunds are outside the app).
 * A cancelled invoice stays on record; the student can be invoiced for the
 * same fee again. Audited.
 */
export async function cancelInvoice(db: Db, actor: Actor, input: unknown): Promise<Result<InvoiceView>> {
  return run(async () => {
    const body = asBody(input);
    const invoiceId = readUuid(body, "invoiceId", { required: true })!;
    const reason = readText(body, "reason", { nullable: true, max: 200 }) ?? null;

    const outcome = await db.transaction(async (tx): Promise<Result<null>> => {
      const inv = await lockInvoice(tx, actor.schoolId, invoiceId);
      if (!inv) return notFound("That invoice");
      if (inv.status === "cancelled") return fail(409, "That invoice is already cancelled.");
      if (inv.paidAmountKobo > 0) {
        return fail(409, "Money has been paid against this invoice, so it can't be cancelled.");
      }
      await tx.execute(sql`update invoices set status = 'cancelled' where id = ${invoiceId}`);
      await audit(tx, actor, actor.schoolId, "invoices.cancelled", "invoice", invoiceId, {
        studentId: inv.studentId, title: inv.title, amountKobo: inv.amountKobo, reason,
      });
      return ok(null);
    });
    if (!outcome.ok) return outcome;
    const [view] = await rows<InvoiceView>(db, sql`${INVOICE_SELECT} where i.id = ${invoiceId}`);
    return ok(view);
  }, MESSAGES);
}

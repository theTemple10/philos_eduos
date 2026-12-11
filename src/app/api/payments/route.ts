import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { actorOf, requirePermission } from "@/lib/auth/context";
import type { Permission } from "@/lib/auth/permissions";
import { readJson, reply, serverError } from "@/lib/api/reply";
import { PAYMENT_ACTIONS } from "@/lib/payments/actions";
import { paystack, paystackConfigured } from "@/lib/payments/paystack";
import {
  cancelInvoice,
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
} from "@/lib/school/payments";

/**
 * ?section=feeSchedules: the school's fee schedules (fees:manage).
 * ?section=invoices: invoices for the students the caller reaches (invoices:read).
 * ?reference=<ref>: one payment, or null (payments:read).
 * Otherwise: payments for the students the caller reaches (payments:read).
 */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const section = params.get("section");
    const reference = params.get("reference");

    if (section === "feeSchedules") {
      const auth = await requirePermission("fees:manage");
      if (!auth.ok) return auth.response;
      return NextResponse.json(await listFeeSchedules(db, actorOf(auth.ctx)));
    }
    if (section === "invoices") {
      const auth = await requirePermission("invoices:read");
      if (!auth.ok) return auth.response;
      return NextResponse.json(await listInvoices(db, actorOf(auth.ctx), auth.scope));
    }
    const auth = await requirePermission("payments:read");
    if (!auth.ok) return auth.response;
    if (reference) {
      return NextResponse.json(await paymentByReference(db, actorOf(auth.ctx), auth.scope, reference.trim()));
    }
    return NextResponse.json(await listPayments(db, actorOf(auth.ctx), auth.scope));
  } catch (err) {
    return serverError("GET /api/payments", err);
  }
}

const NEEDS: Record<string, Permission> = {
  [PAYMENT_ACTIONS.createFeeSchedule]: "fees:manage",
  [PAYMENT_ACTIONS.updateFeeSchedule]: "fees:manage",
  [PAYMENT_ACTIONS.createInvoice]: "fees:manage",
  [PAYMENT_ACTIONS.generateInvoices]: "fees:manage",
  [PAYMENT_ACTIONS.cancelInvoice]: "fees:manage",
  [PAYMENT_ACTIONS.recordPayment]: "fees:manage",
  [PAYMENT_ACTIONS.initializePayment]: "payments:make",
  [PAYMENT_ACTIONS.verifyPayment]: "payments:read",
};

/** Body: { action, ...fields }; see PAYMENT_ACTIONS and src/lib/school/payments.ts. */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const action = body && typeof body === "object" ? (body as { action?: unknown }).action : undefined;
    const permission = typeof action === "string" ? NEEDS[action] : undefined;
    if (!permission) return NextResponse.json({ error: "Unknown action." }, { status: 400 });

    const auth = await requirePermission(permission);
    if (!auth.ok) return auth.response;
    const actor = actorOf(auth.ctx);

    switch (action) {
      case PAYMENT_ACTIONS.createFeeSchedule:
        return reply(await createFeeSchedule(db, actor, body), 201);
      case PAYMENT_ACTIONS.updateFeeSchedule:
        return reply(await updateFeeSchedule(db, actor, body));
      case PAYMENT_ACTIONS.createInvoice:
        return reply(await createInvoice(db, actor, body), 201);
      case PAYMENT_ACTIONS.generateInvoices:
        return reply(await generateInvoices(db, actor, body));
      case PAYMENT_ACTIONS.cancelInvoice:
        return reply(await cancelInvoice(db, actor, body));
      case PAYMENT_ACTIONS.recordPayment:
        return reply(await recordPayment(db, actor, body), 201);
      case PAYMENT_ACTIONS.initializePayment: {
        if (!paystackConfigured()) {
          return NextResponse.json({ error: "Online payments aren't switched on for this site yet." }, { status: 503 });
        }
        // Paystack appends ?trxref=…&reference=…; the dashboard then asks us to verify.
        const callbackUrl = `${process.env.SITE_URL?.trim() || new URL(request.url).origin}/dashboard`;
        return reply(await startPayment(db, actor, auth.scope, body, paystack(), callbackUrl));
      }
      default:
        return reply(await verifyPayment(db, actor, auth.scope, body, paystack()));
    }
  } catch (err) {
    return serverError("POST /api/payments", err);
  }
}

/** ?id=<fee schedule id>. Refused once invoices have been issued for it. */
export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission("fees:manage");
    if (!auth.ok) return auth.response;
    return reply(await deleteFeeSchedule(db, actorOf(auth.ctx), new URL(request.url).searchParams.get("id")));
  } catch (err) {
    return serverError("DELETE /api/payments", err);
  }
}
